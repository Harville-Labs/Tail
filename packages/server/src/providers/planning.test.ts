import { describe, expect, test } from 'bun:test';
import githubRecorded from './fixtures/github.json';
import gitlabRecorded from './fixtures/gitlab.json';
import { createGitHubProvider } from './github.ts';
import { createGitLabProvider } from './gitlab.ts';
import { type Exchange, replayFetch, stubGitHubApp } from './replay.ts';

/**
 * Planning fields against responses shaped like the documented ones: GitHub's issue
 * `state_reason` and milestone endpoints, GitLab's issue `due_date`, `weight`, and `milestone_id`
 * and its project milestone endpoints. Each answer is a recorded issue with these fields set.
 */
const githubIssue = (githubRecorded as Exchange[])[0]?.body as Record<string, unknown>;
const gitlabIssue = (gitlabRecorded as Exchange[])[0]?.body as Record<string, unknown>;
const ghPath = `/repos/acme/app/issues/${githubIssue.number}`;
const glProject = '/api/v4/projects/acme%2Fapp';
const glPath = `${glProject}/issues/${gitlabIssue.iid}`;

const answer = (method: string, path: string, body: unknown, status = 200): Exchange => ({
  method,
  path,
  requestBody: null,
  status,
  headers: { 'content-type': 'application/json' },
  body,
});

const github = (steps: Exchange[]) => {
  const replay = replayFetch(steps);
  return {
    ...replay,
    provider: createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() }),
  };
};
const gitlab = (steps: Exchange[]) => {
  const replay = replayFetch(steps);
  return { ...replay, provider: createGitLabProvider({ fetch: replay.fetch }) };
};

const ghConnection = {
  baseUrl: 'https://api.github.com',
  repo: 'acme/app',
  auth: { kind: 'installation' as const, installationId: 7 },
};
const glConnection = {
  baseUrl: 'https://gitlab.com',
  repo: 'acme/app',
  auth: { kind: 'token' as const, token: 'glpat-x' },
};

const ghMilestone = {
  number: 3,
  html_url: 'https://github.com/acme/app/milestone/3',
  title: 'v1.0',
  description: null,
  state: 'open',
  due_on: '2026-12-15T08:00:00Z',
  updated_at: '2026-11-29T10:00:00Z',
};

describe('GitHub planning fields', () => {
  test('reads the close reason, folding a duplicate into not planned but keeping it raw', async () => {
    const { provider } = github([
      answer('GET', ghPath, { ...githubIssue, state: 'closed', state_reason: 'duplicate' }),
    ]);
    const issue = await provider.getIssue({
      connection: ghConnection,
      externalId: String(githubIssue.number),
    });
    expect(issue?.fields.closeReason).toBe('not_planned');
    expect(issue?.stateReason).toBe('duplicate');
    expect(issue?.fields).not.toHaveProperty('dueDate');
    expect(issue?.fields).not.toHaveProperty('estimate');
  });

  test('closing sends the reason, and a new reason on a closed issue reopens it first', async () => {
    const closed = { ...githubIssue, state: 'closed', state_reason: 'not_planned' };
    const { provider, sent } = github([
      answer('PATCH', ghPath, closed),
      answer('PATCH', ghPath, { ...githubIssue, state: 'open', state_reason: 'reopened' }),
      answer('PATCH', ghPath, closed),
    ]);
    const externalId = String(githubIssue.number);
    await provider.updateIssue({
      connection: ghConnection,
      externalId,
      patch: { state: 'closed', closeReason: 'not_planned' },
      copies: [],
    });
    await provider.updateIssue({
      connection: ghConnection,
      externalId,
      patch: { closeReason: 'not_planned' },
      copies: [],
    });
    expect(sent.map((r) => r.body)).toEqual([
      { state: 'closed', state_reason: 'not_planned' },
      { state: 'open' },
      { state: 'closed', state_reason: 'not_planned' },
    ]);
  });

  test('sets the milestone by number, never sends a due date or estimate, and clears with null', async () => {
    const { provider, sent } = github([
      answer('PATCH', ghPath, { ...githubIssue, milestone: ghMilestone }),
      answer('PATCH', ghPath, { ...githubIssue, milestone: null }),
    ]);
    const externalId = String(githubIssue.number);
    const set = await provider.updateIssue({
      connection: ghConnection,
      externalId,
      patch: { milestone: 'v1.0', dueDate: '2026-12-01', estimate: 3 },
      copies: [],
      milestoneId: '3',
    });
    expect(set.fields.milestone).toBe('v1.0');
    expect(set.milestoneId).toBe('3');
    await provider.updateIssue({
      connection: ghConnection,
      externalId,
      patch: { milestone: null },
      copies: [],
      milestoneId: null,
    });
    expect(sent.map((r) => r.body)).toEqual([{ milestone: 3 }, { milestone: null }]);
  });

  test('milestones read the due date part and write noon UTC, so the date never shifts', async () => {
    const { provider, sent } = github([
      answer('GET', '/repos/acme/app/milestones?state=all&per_page=100', [ghMilestone]),
      answer('POST', '/repos/acme/app/milestones', ghMilestone, 201),
      answer('PATCH', '/repos/acme/app/milestones/3', { ...ghMilestone, due_on: null }),
    ]);
    const [listed] = await provider.listMilestones({ connection: ghConnection });
    expect(listed).toMatchObject({
      externalId: '3',
      fields: { title: 'v1.0', description: '', dueDate: '2026-12-15', state: 'open' },
    });
    await provider.createMilestone({
      connection: ghConnection,
      fields: { title: 'v1.0', description: 'First', dueDate: '2026-12-15', state: 'open' },
    });
    const cleared = await provider.updateMilestone({
      connection: ghConnection,
      externalId: '3',
      patch: { dueDate: null },
    });
    expect(cleared.fields.dueDate).toBeNull();
    expect(sent.slice(1).map((r) => r.body)).toEqual([
      { title: 'v1.0', description: 'First', state: 'open', due_on: '2026-12-15T12:00:00Z' },
      { due_on: null },
    ]);
  });
});

const glMilestone = {
  id: 41,
  iid: 2,
  project_id: 9,
  web_url: 'https://gitlab.com/acme/app/-/milestones/2',
  title: 'v1.0',
  description: 'First',
  state: 'active',
  due_date: '2026-12-15',
  updated_at: '2026-11-29T10:00:00Z',
};

describe('GitLab planning fields', () => {
  test('due date, weight, and milestone are written and read back', async () => {
    const { provider, sent } = gitlab([
      answer('PUT', glPath, {
        ...gitlabIssue,
        due_date: '2026-12-01',
        weight: 3,
        milestone: { id: 41, title: 'v1.0' },
      }),
    ]);
    const issue = await provider.updateIssue({
      connection: glConnection,
      externalId: String(gitlabIssue.iid),
      patch: { dueDate: '2026-12-01', estimate: 3, milestone: 'v1.0', closeReason: 'completed' },
      copies: [],
      milestoneId: '41',
    });
    expect(sent[0]?.body).toEqual({ milestone_id: 41, due_date: '2026-12-01', weight: 3 });
    expect(issue.fields).toMatchObject({ dueDate: '2026-12-01', estimate: 3, milestone: 'v1.0' });
    expect(issue.fields).not.toHaveProperty('closeReason');
    expect(issue.milestoneId).toBe('41');
  });

  test('an issue without a weight key, as on GitLab Free, carries no estimate', async () => {
    const { weight: _weight, ...free } = gitlabIssue;
    const { provider } = gitlab([
      answer('GET', glPath, free),
      answer('GET', `${glPath}/links`, []),
    ]);
    const issue = await provider.getIssue({
      connection: glConnection,
      externalId: String(gitlabIssue.iid),
    });
    expect(issue?.fields).not.toHaveProperty('estimate');
    expect(issue?.fields.dueDate).toBeNull();
  });

  test('a refused weight is sent again without it, and the answer carries no estimate', async () => {
    const { provider, sent } = gitlab([
      answer('PUT', glPath, { message: { weight: ['is not available'] } }, 400),
      answer('PUT', glPath, { ...gitlabIssue, weight: null, due_date: '2026-12-01' }),
    ]);
    const issue = await provider.updateIssue({
      connection: glConnection,
      externalId: String(gitlabIssue.iid),
      patch: { dueDate: '2026-12-01', estimate: 3 },
      copies: [],
    });
    expect(sent.map((r) => r.body)).toEqual([
      { due_date: '2026-12-01', weight: 3 },
      { due_date: '2026-12-01' },
    ]);
    expect(issue.fields).not.toHaveProperty('estimate');
  });

  test('a milestone is cleared with milestone_id 0, and milestones map active to open', async () => {
    const { provider, sent } = gitlab([
      answer('PUT', glPath, { ...gitlabIssue, milestone: null }),
      answer('GET', `${glProject}/milestones?per_page=100&page=1`, [glMilestone]),
      answer('PUT', `${glProject}/milestones/41`, { ...glMilestone, state: 'closed' }),
    ]);
    await provider.updateIssue({
      connection: glConnection,
      externalId: String(gitlabIssue.iid),
      patch: { milestone: null },
      copies: [],
      milestoneId: null,
    });
    const [listed] = await provider.listMilestones({ connection: glConnection });
    expect(listed).toMatchObject({
      externalId: '41',
      fields: { title: 'v1.0', description: 'First', dueDate: '2026-12-15', state: 'open' },
    });
    const closed = await provider.updateMilestone({
      connection: glConnection,
      externalId: '41',
      patch: { state: 'closed', dueDate: null },
    });
    expect(closed.fields.state).toBe('closed');
    expect(sent.map((r) => r.body)).toEqual([
      { milestone_id: 0 },
      null,
      { due_date: null, state_event: 'close' },
    ]);
  });
});
