import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createSigner, discordVerifier } from '@tail/server';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { LINK_PURPOSE, LinkToken } from '../chat.ts';
import { type DiscordDeps, discordInteraction } from './handlers.ts';
import { MODAL_PREFIX } from './interaction.ts';

const APP = '1100000000000000001';
const NOW = 1_800_000_000;
const ADA = { id: '1300000000000000042', username: 'ada', global_name: 'Ada L' };
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUBLIC_KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url').toString(
  'hex',
);

function signed(body: unknown, options: { timestamp?: number; key?: typeof privateKey } = {}) {
  const rawBody = JSON.stringify(body);
  const timestamp = String(options.timestamp ?? NOW);
  const signature = sign(null, Buffer.from(timestamp + rawBody), options.key ?? privateKey);
  return {
    rawBody,
    headers: new Headers({
      'x-signature-ed25519': signature.toString('hex'),
      'x-signature-timestamp': timestamp,
      'content-type': 'application/json',
    }),
  };
}

const inGuild = (type: number, data?: unknown) => ({
  type,
  application_id: APP,
  guild_id: '1200000000000000007',
  member: { user: ADA },
  data,
});
const tail = (options: { name: string; value: string; focused?: boolean }[]) =>
  inGuild(2, { name: 'tail', type: 1, options });
const typing = (value: string) =>
  inGuild(4, { name: 'tail', type: 1, options: [{ name: 'project', value, focused: true }] });
const modalSubmit = (customId: string, title: string, body: string) =>
  inGuild(5, {
    custom_id: customId,
    components: [
      { type: 1, components: [{ type: 4, custom_id: 'title', value: title }] },
      { type: 1, components: [{ type: 4, custom_id: 'body', value: body }] },
    ],
  });

type Reply = {
  type: number;
  data: {
    content?: string;
    flags?: number;
    allowed_mentions?: unknown;
    choices?: { name: string; value: string }[];
    custom_id?: string;
    components?: { components: { custom_id: string; value?: string }[] }[];
  };
};

async function setup(env: TestDb) {
  const deps: DiscordDeps = {
    services: env.services,
    signer: createSigner(Buffer.alloc(32, 5)),
    origin: 'https://tail.example',
    applicationId: APP,
    verify: discordVerifier(PUBLIC_KEY),
    nowSeconds: () => NOW,
  };
  const owner = await createUser(env.db, { name: 'Owner' });
  const shop = await env.services.projects.create(owner, { key: 'SHOP', name: 'Shop' });
  const docs = await env.services.projects.create(owner, { key: 'DOCS', name: 'Docs' });
  const ada = await createUser(env.db, { name: 'Ada' });
  await env.services.memberships.add(owner, shop.id, { email: ada.email, role: 'reporter' });
  await env.services.memberships.add(owner, docs.id, { email: ada.email, role: 'viewer' });
  const send = async (body: unknown) => {
    const response = await discordInteraction(signed(body), deps);
    expect(response.status).toBe(200);
    return (await response.json()) as Reply;
  };
  const link = async () => {
    const workspace = await env.services.chat.ensureWorkspace('discord', APP, 'Discord');
    await env.services.chat.linkToMe(ada, workspace.id, ADA.id);
  };
  return { deps, owner, shop, docs, ada, send, link };
}

describe.skipIf(!testDatabaseUrl)('Discord interactions', () => {
  const t = useTestDatabase();

  test('answers a signed PING with PONG and refuses bad, foreign, and stale signatures', async () => {
    const s = await setup(t());
    expect(await s.send({ type: 1 })).toEqual({ type: 1 } as Reply);
    const other = generateKeyPairSync('ed25519').privateKey;
    const garbled = signed({ type: 1 });
    garbled.headers.set('x-signature-ed25519', '00'.repeat(64));
    for (const req of [
      garbled,
      signed({ type: 1 }, { key: other }),
      signed({ type: 1 }, { timestamp: NOW - 301 }),
    ]) {
      expect((await discordInteraction(req, s.deps)).status).toBe(401);
    }
    const unparsable = signed({ type: 1 });
    unparsable.rawBody = 'nope';
    expect((await discordInteraction(unparsable, s.deps)).status).toBe(401);
  });

  test('an unlinked user gets a signed link and no project suggestions', async () => {
    const s = await setup(t());
    expect((await s.send(typing(''))).data.choices).toEqual([]);
    const reply = await s.send(tail([{ name: 'project', value: 'SHOP' }]));
    expect(reply.type).toBe(4);
    expect(reply.data.flags).toBe(64);
    expect(reply.data.allowed_mentions).toEqual({ parse: [] });
    const url = /\(<(https:\/\/tail\.example\/integrations\/discord\/link\?token=[^>]+)>\)/.exec(
      reply.data.content ?? '',
    )?.[1];
    if (!url) throw new Error(`No link in: ${reply.data.content}`);
    const token = new URL(url).searchParams.get('token') ?? '';
    expect(s.deps.signer.verify(LINK_PURPOSE, token, LinkToken)).toEqual({
      provider: 'discord',
      workspace: APP,
      user: ADA.id,
      name: 'Ada L',
    });
  });

  test('autocomplete suggests only projects the linked user can create in, filtered by what they type', async () => {
    const s = await setup(t());
    await s.link();
    expect((await s.send(typing(''))).data.choices).toEqual([
      { name: 'SHOP · Shop', value: 'SHOP' },
    ]);
    expect((await s.send(typing('sh'))).data.choices).toHaveLength(1);
    expect((await s.send(typing('docs'))).data.choices).toEqual([]);
  });

  test('/tail opens the modal for a creatable project and refuses a project the user only views', async () => {
    const s = await setup(t());
    await s.link();
    const modal = await s.send(
      tail([
        { name: 'project', value: 'shop' },
        { name: 'title', value: 'Crash on save' },
      ]),
    );
    expect(modal.type).toBe(9);
    expect(modal.data.custom_id).toBe(`${MODAL_PREFIX}${s.shop.id}`);
    expect(modal.data.components?.[0]?.components[0]).toMatchObject({
      custom_id: 'title',
      value: 'Crash on save',
    });

    const refused = await s.send(tail([{ name: 'project', value: 'DOCS' }]));
    expect(refused.type).toBe(4);
    expect(refused.data.content).toContain('can’t create issues');
  });

  test('submitting the modal creates the issue as the linked user, and a viewer’s project is refused', async () => {
    const env = t();
    const s = await setup(env);
    await s.link();
    const created = await s.send(
      modalSubmit(`${MODAL_PREFIX}${s.shop.id}`, 'Export fails @everyone', 'Large files 500.'),
    );
    expect(created.type).toBe(4);
    expect(created.data.flags).toBe(64);
    expect(created.data.allowed_mentions).toEqual({ parse: [] });
    expect(created.data.content).toBe(
      'Created [SHOP-1: Export fails @everyone](<https://tail.example/projects/SHOP/issues/1>).',
    );
    const { issues } = await env.services.issues.list(s.owner, s.shop.id);
    expect(issues.map((i) => [i.title, i.source, i.reporter?.id])).toEqual([
      ['Export fails @everyone', 'discord', s.ada.userId],
    ]);

    const refused = await s.send(modalSubmit(`${MODAL_PREFIX}${s.docs.id}`, 'Nope', ''));
    expect(refused.data.content).toStartWith('Tail did not create the issue:');
    expect((await env.services.issues.list(s.owner, s.docs.id)).issues).toEqual([]);
  });
});
