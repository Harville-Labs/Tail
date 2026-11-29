import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import type { ProjectId, UserActor } from '@tail/domain';
import { eq } from 'drizzle-orm';
import { externalLinks } from '../db/schema/index.ts';
import githubRecorded from '../providers/fixtures/github.json';
import gitlabRecorded from '../providers/fixtures/gitlab.json';
import { createGitHubProvider } from '../providers/github.ts';
import { createGitLabProvider } from '../providers/gitlab.ts';
import { providerRegistry } from '../providers/registry.ts';
import { type Exchange, replayFetch, stubGitHubApp } from '../providers/replay.ts';
import type { ProviderKind, WebhookRequest } from '../providers/types.ts';
import {
  connectGitHubRepository,
  createUser,
  TEST_APP_WEBHOOK_SECRET,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { createSync } from './index.ts';

const reply = (path: string, body: unknown): Exchange => ({
  method: 'GET',
  path,
  requestBody: null,
  status: 200,
  headers: { 'content-type': 'application/json' },
  body,
});

function recordedBody(exchanges: Exchange[], method: string, path: string) {
  const found = exchanges.find((e) => e.method === method && e.path.split('?')[0] === path);
  if (!found) throw new Error(`No recorded ${method} ${path}`);
  return found.body as Record<string, unknown>;
}

type Case = {
  provider: ProviderKind;
  repo: string;
  number: string;
  script: (state: 'open' | 'closed') => Exchange[];
  closedWebhook: (secret: string) => WebhookRequest;
};

const github: Case = (() => {
  const exchanges = githubRecorded as Exchange[];
  const path = '/repos/acme/app/issues/4';
  const issue = recordedBody(exchanges, 'GET', path);
  return {
    provider: 'github',
    repo: 'acme/app',
    number: '4',
    script: (state) => [
      reply(path, {
        ...issue,
        state,
        updated_at: `2026-11-29T1${state === 'open' ? 0 : 1}:00:00Z`,
      }),
      reply(`${path}/comments?per_page=100`, []),
    ],
    closedWebhook: (secret) => {
      const rawBody = JSON.stringify({
        action: 'closed',
        issue: { ...issue, state: 'closed' },
        installation: { id: 7 },
        repository: { full_name: 'acme/app' },
      });
      const signature = createHmac('sha256', secret).update(rawBody).digest('hex');
      return {
        headers: new Headers({
          'x-github-event': 'issues',
          'x-hub-signature-256': `sha256=${signature}`,
        }),
        rawBody,
      };
    },
  };
})();

const gitlab: Case = (() => {
  const exchanges = gitlabRecorded as Exchange[];
  const path = '/api/v4/projects/acme%2Fapp/issues/3';
  const issue = recordedBody(exchanges, 'GET', path);
  return {
    provider: 'gitlab',
    repo: 'acme/app',
    number: '3',
    script: (state) => [
      reply(path, {
        ...issue,
        state: state === 'open' ? 'opened' : 'closed',
        updated_at: `2026-11-29T1${state === 'open' ? 0 : 1}:00:00Z`,
      }),
      reply(`${path}/links`, []),
      reply(`${path}/notes?order_by=created_at&sort=asc&per_page=100&page=1`, []),
    ],
    closedWebhook: (secret) => ({
      headers: new Headers({ 'x-gitlab-event': 'Issue Hook', 'x-gitlab-token': secret }),
      rawBody: JSON.stringify({
        object_kind: 'issue',
        object_attributes: { iid: 3, state: 'closed', action: 'close' },
      }),
    }),
  };
})();

async function connect(env: TestDb, c: Case, owner: UserActor, projectId: ProjectId) {
  if (c.provider === 'github') {
    const { integrationId } = await connectGitHubRepository(env, projectId, c.repo);
    return { integrationId, webhookSecret: TEST_APP_WEBHOOK_SECRET };
  }
  const { integration, webhookSecret } = await env.services.integrations.create(owner, projectId, {
    provider: 'gitlab',
    repo: c.repo,
    token: 'test-token',
  });
  return { integrationId: integration.id, webhookSecret };
}

async function setup(env: TestDb, c: Case) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const { integrationId, webhookSecret } = await connect(env, c, owner, project.id);
  const replay = replayFetch([...c.script('open'), ...c.script('closed')]);
  const githubApp = stubGitHubApp({ secret: TEST_APP_WEBHOOK_SECRET });
  const providers = providerRegistry({
    github: createGitHubProvider({ fetch: replay.fetch, app: githubApp }),
    gitlab: createGitLabProvider({ fetch: replay.fetch }),
  });
  const sync = createSync({ ...env, providers, githubApp });
  await env.jobs.boss.deleteAllJobs();
  const deliver = (request: WebhookRequest) =>
    c.provider === 'github'
      ? sync.receiveAppWebhook({ request })
      : sync.receiveWebhook({ provider: c.provider, integrationId, request });
  return { owner, integration: { id: integrationId }, webhookSecret, sync, replay, deliver };
}

describe.skipIf(!testDatabaseUrl)('an issue closed by a merged pull request', () => {
  const t = useTestDatabase();

  for (const c of [github, gitlab]) {
    test(`a ${c.provider} issue-closed webhook moves the synced issue to done`, async () => {
      const env = t();
      const s = await setup(env, c);
      await s.sync.pullIssue({ integrationId: s.integration.id, externalId: c.number });
      const [link] = await env.db
        .select()
        .from(externalLinks)
        .where(eq(externalLinks.externalId, c.number));
      if (!link?.issueId) throw new Error('The issue was not imported.');
      const issueId = link.issueId;
      await env.services.issues.update(s.owner, issueId, {
        version: (await env.services.issues.get(s.owner, issueId)).version,
        status: 'In progress',
      });
      await env.jobs.boss.deleteAllJobs();

      const outcome = await s.deliver(c.closedWebhook(s.webhookSecret));
      expect(outcome).toBe('queued');
      const pull = { integrationId: s.integration.id, externalId: c.number };
      const jobs = await env.jobs.boss.findJobs('sync.pull-issue');
      expect(jobs.map((job) => job.data)).toEqual([pull]);
      await s.sync.pullIssue(pull);

      const issue = await env.services.issues.get(s.owner, issueId);
      expect(issue.status.name).toBe('Done');
      expect(issue.closedAt).not.toBeNull();
      expect(s.replay.sent.filter((r) => r.method !== 'GET')).toEqual([]);
      expect(s.replay.remaining()).toBe(0);
    });
  }
});
