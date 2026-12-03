import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { renderNotification } from '@tail/domain';
import { statusRef } from '@tail/domain/testing';
import { notificationBlocks } from './blocks.ts';
import { createSlackApi, SLACK_BOT_SCOPES, SLACK_SHORTCUT_ID } from './client.ts';
import { fakeSlack } from './fake-slack.ts';
import { slackNotifier } from './notifier.ts';
import { verifySlackRequest } from './verify.ts';

const message = renderNotification({
  issue: {
    key: 'SHOP-3',
    title: 'Hi <!channel> & <@U1>',
    status: statusRef('Triage'),
    type: 'feedback',
    source: 'intake',
    milestone: null,
    dueDate: null,
    intakeMeta: null,
  },
  project: { key: 'SHOP', name: 'Shop' },
  issueUrl: 'https://tail.example/projects/SHOP/issues/3',
  links: [
    {
      provider: 'github',
      kind: 'issue',
      state: null,
      repo: 'acme/shop',
      externalNumber: 9,
      externalUrl: 'https://github.com/acme/shop/issues/9',
    },
  ],
});

describe('Slack blocks', () => {
  test('escape meta names and values so a feedback form cannot mention anyone', () => {
    const withMeta = renderNotification({
      issue: {
        key: 'SHOP-4',
        title: 'Meta',
        status: statusRef('Triage'),
        type: 'feedback',
        source: 'intake',
        milestone: null,
        dueDate: null,
        intakeMeta: [{ name: '<!channel>', value: '<@U1> & <https://evil.test|reset>' }],
      },
      project: { key: 'SHOP', name: 'Shop' },
      issueUrl: 'https://tail.example/projects/SHOP/issues/4',
      links: [],
    });
    const all = JSON.stringify(notificationBlocks(withMeta).blocks);
    expect(all).not.toContain('<!channel>');
    expect(all).not.toContain('<@U1>');
    expect(all).not.toContain('<https://evil.test');
    expect(all).toContain('&lt;@U1&gt; &amp; &lt;https://evil.test|reset&gt;');
  });

  test('escape user text so a title cannot mention anyone, and link Tail and GitHub', () => {
    const { text, blocks } = notificationBlocks(message);
    const all = JSON.stringify(blocks);
    expect(all).not.toContain('<!channel>');
    expect(all).toContain('Hi &lt;!channel&gt; &amp; &lt;@U1&gt;');
    expect(all).toContain('<https://tail.example/projects/SHOP/issues/3|SHOP-3: Hi');
    expect(all).toContain('<https://github.com/acme/shop/issues/9|GitHub acme/shop#9>');
    expect(all).toContain('via feedback form');
    expect(text).toBe('New feedback in Shop: SHOP-3 Hi &lt;!channel&gt; &amp; &lt;@U1&gt;');
  });
});

describe('Slack notifier', () => {
  const target = { channelId: 'C0FEEDBACK', botToken: 'xoxb-test', webhookUrl: null };

  test('posts with chat.postMessage and edits the same ts with chat.update', async () => {
    const slack = fakeSlack();
    const notifier = slackNotifier(createSlackApi({ apiUrl: slack.apiUrl, fetch: slack.fetch }));
    const { externalMessageId } = await notifier.post(target, message);
    expect(await notifier.update(target, externalMessageId, message)).toBe('updated');

    expect(slack.calls.map((c) => [c.method, c.token, c.args.channel])).toEqual([
      ['chat.postMessage', 'xoxb-test', 'C0FEEDBACK'],
      ['chat.update', 'xoxb-test', 'C0FEEDBACK'],
    ]);
    expect(slack.calls[1]?.args.ts).toBe(externalMessageId);
    expect(slack.calls[0]?.args.blocks).toEqual(notificationBlocks(message).blocks);
  });

  test('reports a message deleted in Slack as missing and rethrows other errors', async () => {
    const slack = fakeSlack();
    const notifier = slackNotifier(createSlackApi({ apiUrl: slack.apiUrl, fetch: slack.fetch }));
    expect(await notifier.update(target, '123.456', message)).toBe('missing');
    await expect(notifier.post({ ...target, botToken: null }, message)).rejects.toThrow(
      'Reconnect the workspace',
    );
  });
});

describe('verifySlackRequest', () => {
  const signingSecret = 'shh';
  const rawBody = 'command=%2Ftail&team_id=T1';
  const sign = (timestamp: number, body = rawBody, secret = signingSecret) =>
    new Headers({
      'x-slack-request-timestamp': String(timestamp),
      'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`,
    });
  const now = 1_800_000_000;

  test('accepts a request signed with the secret inside the five-minute window', () => {
    expect(
      verifySlackRequest({ signingSecret, headers: sign(now - 299), rawBody, nowSeconds: now }),
    ).toBe(true);
  });

  test('refuses a stale timestamp, another secret, an edited body, and missing headers', () => {
    const check = (headers: Headers, body = rawBody) =>
      verifySlackRequest({ signingSecret, headers, rawBody: body, nowSeconds: now });
    expect(check(sign(now - 301))).toBe(false);
    expect(check(sign(now + 301))).toBe(false);
    expect(check(sign(now, rawBody, 'other'))).toBe(false);
    expect(check(sign(now), `${rawBody}&x=1`)).toBe(false);
    expect(check(new Headers())).toBe(false);
  });
});

describe('Slack app manifest', () => {
  test('asks for exactly the bot scopes Tail uses and points at Tail’s Slack routes', async () => {
    const text = await Bun.file(
      new URL('../../../../../deploy/slack/manifest.yaml', import.meta.url),
    ).text();
    const manifest = Bun.YAML.parse(text) as {
      oauth_config: { scopes: { bot: string[] }; redirect_urls: string[] };
      features: { slash_commands: { url: string }[]; shortcuts: { callback_id: string }[] };
      settings: { interactivity: { request_url: string } };
    };
    expect(manifest.oauth_config.scopes.bot).toEqual([...SLACK_BOT_SCOPES]);
    expect(manifest.oauth_config.redirect_urls[0]).toEndWith('/integrations/slack/oauth');
    expect(manifest.features.slash_commands[0]?.url).toEndWith('/integrations/slack/commands');
    expect(manifest.features.shortcuts[0]?.callback_id).toBe(SLACK_SHORTCUT_ID);
    expect(manifest.settings.interactivity.request_url).toEndWith(
      '/integrations/slack/interactions',
    );
  });
});
