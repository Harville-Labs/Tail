import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { createSigner, createSlackApi, SLACK_SHORTCUT_ID } from '@tail/server';
import {
  createUser,
  type FakeSlack,
  fakeSlack,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '@tail/server/testing';
import { sql } from 'drizzle-orm';
import { LINK_PURPOSE, LinkToken } from '../chat.ts';
import { type SlackDeps, slackCommand, slackInteraction } from './handlers.ts';
import { MODAL_ID } from './modal.ts';

const SECRET = 'signing-secret';
const NOW = 1_800_000_000;
const RESPONSE_URL = 'https://hooks.slack.com/commands/T0ACME/1/abc';

function signed(rawBody: string, options: { timestamp?: number; secret?: string } = {}) {
  const timestamp = options.timestamp ?? NOW;
  const signature = createHmac('sha256', options.secret ?? SECRET)
    .update(`v0:${timestamp}:${rawBody}`)
    .digest('hex');
  return {
    rawBody,
    headers: new Headers({
      'x-slack-request-timestamp': String(timestamp),
      'x-slack-signature': `v0=${signature}`,
      'content-type': 'application/x-www-form-urlencoded',
    }),
  };
}

const command = (fields: Record<string, string> = {}) =>
  new URLSearchParams({
    team_id: 'T0ACME',
    user_id: 'U0ADA',
    trigger_id: 'trigger-1',
    text: '',
    response_url: RESPONSE_URL,
    ...fields,
  }).toString();

const interaction = (payload: unknown) =>
  new URLSearchParams({ payload: JSON.stringify(payload) }).toString();

async function setup(env: TestDb) {
  const slack = fakeSlack();
  const deps: SlackDeps = {
    services: env.services,
    slack: createSlackApi({ apiUrl: slack.apiUrl, fetch: slack.fetch }),
    signer: createSigner(Buffer.alloc(32, 3)),
    origin: 'https://tail.example',
    signingSecret: SECRET,
    fetch: slack.fetch as unknown as typeof fetch,
    nowSeconds: () => NOW,
  };
  const owner = await createUser(env.db, { name: 'Owner' });
  const shop = await env.services.projects.create(owner, { key: 'SHOP', name: 'Shop' });
  const docs = await env.services.projects.create(owner, { key: 'DOCS', name: 'Docs' });
  await env.services.chat.install(owner, shop.id, {
    provider: 'slack',
    externalId: 'T0ACME',
    name: 'Acme',
    botToken: 'xoxb-acme',
  });
  const ada = await createUser(env.db, { name: 'Ada' });
  await env.services.memberships.add(owner, shop.id, { email: ada.email, role: 'reporter' });
  await env.services.memberships.add(owner, docs.id, { email: ada.email, role: 'viewer' });
  return { slack, deps, owner, shop, docs, ada };
}

async function verifyEmail(env: TestDb, email: string) {
  await env.db.execute(sql`update "user" set email_verified = true where email = ${email}`);
}

function openedView(slack: FakeSlack) {
  const [open] = slack.named('views.open');
  return open?.args.view as {
    callback_id: string;
    private_metadata: string;
    blocks: {
      block_id: string;
      element: { options?: { value: string }[]; initial_value?: string };
    }[];
  };
}

describe.skipIf(!testDatabaseUrl)('Slack requests', () => {
  const t = useTestDatabase();

  test('refuses a wrong signature, another secret, and a stale timestamp', async () => {
    const s = await setup(t());
    const body = command();
    const wrong = signed(body);
    wrong.headers.set('x-slack-signature', 'v0=00');
    for (const req of [
      wrong,
      signed(body, { secret: 'not-it' }),
      signed(body, { timestamp: NOW - 301 }),
    ]) {
      expect((await slackCommand(req, s.deps)).status).toBe(401);
      expect((await slackInteraction(req, s.deps)).status).toBe(401);
    }
    expect(s.slack.calls).toEqual([]);
  });

  test('an unlinked Slack user is told to link, and the link lets /tail open the modal', async () => {
    const env = t();
    const s = await setup(env);
    s.slack.addUser('U0ADA', { email: s.ada.email, confirmed: true, name: 'ada' });

    const first = await slackCommand(signed(command()), s.deps);
    const reply = (await first.json()) as { response_type: string; text: string };
    expect(reply.response_type).toBe('ephemeral');
    const url = /<(https:\/\/tail\.example\/integrations\/slack\/link\?token=[^|]+)\|/.exec(
      reply.text,
    )?.[1];
    if (!url) throw new Error(`No link in: ${reply.text}`);
    const token = decodeURIComponent(new URL(url).searchParams.get('token') ?? '');
    expect(s.deps.signer.verify(LINK_PURPOSE, token, LinkToken)).toEqual({
      provider: 'slack',
      workspace: 'T0ACME',
      user: 'U0ADA',
      name: 'ada',
    });
    expect(s.slack.named('views.open')).toEqual([]);

    const workspace = await env.services.chat.findWorkspace('slack', 'T0ACME');
    if (!workspace) throw new Error('The workspace is not installed.');
    await env.services.chat.linkToMe(s.ada, workspace.id, 'U0ADA');
    expect((await slackCommand(signed(command({ text: 'Crash on save' })), s.deps)).status).toBe(
      200,
    );
    const view = openedView(s.slack);
    expect(view.callback_id).toBe(MODAL_ID);
    const project = view.blocks.find((b) => b.block_id === 'project');
    expect(project?.element.options?.map((o) => o.value)).toEqual([s.shop.id]);
    expect(view.blocks.find((b) => b.block_id === 'title')?.element.initial_value).toBe(
      'Crash on save',
    );
  });

  test('a Slack user whose verified email matches a verified Tail account is linked on first use', async () => {
    const env = t();
    const s = await setup(env);
    await verifyEmail(env, s.ada.email);
    s.slack.addUser('U0ADA', { email: s.ada.email.toUpperCase(), confirmed: true });
    s.slack.addUser('U0EVE', { email: s.ada.email, confirmed: false });

    const unconfirmed = await slackCommand(signed(command({ user_id: 'U0EVE' })), s.deps);
    expect(((await unconfirmed.json()) as { text: string }).text).toContain('Link your Slack');
    expect((await slackCommand(signed(command()), s.deps)).status).toBe(200);
    expect(s.slack.named('views.open')).toHaveLength(1);
  });

  test('the message shortcut prefills the description, and submitting creates the issue as the linked user', async () => {
    const env = t();
    const s = await setup(env);
    await verifyEmail(env, s.ada.email);
    s.slack.addUser('U0ADA', { email: s.ada.email, confirmed: true });

    const shortcut = await slackInteraction(
      signed(
        interaction({
          type: 'message_action',
          callback_id: SLACK_SHORTCUT_ID,
          trigger_id: 'trigger-2',
          team: { id: 'T0ACME' },
          user: { id: 'U0ADA' },
          channel: { id: 'C0GENERAL' },
          message: { text: 'The export button 500s on large files' },
          response_url: RESPONSE_URL,
        }),
      ),
      s.deps,
    );
    expect(shortcut.status).toBe(200);
    const view = openedView(s.slack);
    expect(view.blocks.find((b) => b.block_id === 'body')?.element.initial_value).toBe(
      'The export button 500s on large files',
    );

    const submit = (projectId: string, title: string) =>
      slackInteraction(
        signed(
          interaction({
            type: 'view_submission',
            team: { id: 'T0ACME' },
            user: { id: 'U0ADA' },
            view: {
              callback_id: MODAL_ID,
              private_metadata: view.private_metadata,
              state: {
                values: {
                  project: { value: { selected_option: { value: projectId } } },
                  title: { value: { value: title } },
                  body: { value: { value: 'The export button 500s on large files' } },
                  type: { value: { selected_option: { value: 'bug' } } },
                },
              },
            },
          }),
        ),
        s.deps,
      );

    const refused = await submit(s.docs.id, 'Not allowed here');
    expect(refused.status).toBe(200);
    expect(await refused.json()).toMatchObject({ response_action: 'errors' });

    const created = await submit(s.shop.id, 'Export fails on large files');
    expect(created.status).toBe(200);
    expect(await created.text()).toBe('');
    const { issues } = await env.services.issues.list(s.owner, s.shop.id);
    expect(issues.map((i) => [i.title, i.type, i.source, i.reporter?.id])).toEqual([
      ['Export fails on large files', 'bug', 'slack', s.ada.userId],
    ]);
    expect(s.slack.named('response_url').map((c) => [c.args.url, c.args.response_type])).toEqual([
      [RESPONSE_URL, 'ephemeral'],
    ]);
    expect(String(s.slack.named('response_url')[0]?.args.text)).toContain(
      '<https://tail.example/projects/SHOP/issues/1|SHOP-1: Export fails on large files>',
    );
  });
});
