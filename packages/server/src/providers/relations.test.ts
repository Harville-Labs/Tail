import { describe, expect, test } from 'bun:test';
import { createGitHubProvider } from './github.ts';
import { parseGitHubWebhook } from './github-webhook.ts';
import { createGitLabProvider } from './gitlab.ts';
import { refFromWebUrl } from './gitlab-links.ts';
import { type Exchange, replayFetch, stubGitHubApp } from './replay.ts';
import { ProviderError } from './types.ts';

/*
 * These exchanges are written from GitHub's and GitLab's REST documentation, not recorded: the
 * recorder scripts need a live repository with sub-issues, dependencies, and a paid GitLab tier.
 */

const exchange = (
  method: string,
  path: string,
  body: unknown,
  status = method === 'POST' ? 201 : 200,
): Exchange => ({
  method,
  path,
  requestBody: null,
  status,
  headers: { 'content-type': 'application/json' },
  body,
});

function githubIssue(number: number, extra: Record<string, unknown> = {}) {
  return {
    id: 9000 + number,
    number,
    html_url: `https://github.com/acme/app/issues/${number}`,
    title: `Issue ${number}`,
    body: '',
    state: 'open',
    labels: [],
    updated_at: '2026-11-29T10:00:00Z',
    ...extra,
  };
}

const githubConnection = {
  baseUrl: 'https://api.github.com',
  repo: 'acme/app',
  auth: { kind: 'installation' as const, installationId: 7 },
};

function github(steps: Exchange[]) {
  const replay = replayFetch(steps);
  return {
    ...replay,
    provider: createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() }),
  };
}

describe('GitHub relations', () => {
  test('an issue reads its parent from parent_issue_url and its blockers when it has some', async () => {
    const { provider, remaining } = github([
      exchange(
        'GET',
        '/repos/acme/app/issues/3',
        githubIssue(3, {
          parent_issue_url: 'https://api.github.com/repos/Acme/App/issues/1',
          issue_dependencies_summary: {
            blocked_by: 1,
            blocking: 0,
            total_blocked_by: 1,
            total_blocking: 0,
          },
        }),
      ),
      exchange('GET', '/repos/acme/app/issues/3/dependencies/blocked_by?per_page=100', [
        { id: 9100, html_url: 'https://github.com/acme/lib/issues/8' },
      ]),
    ]);
    const issue = await provider.getIssue({ connection: githubConnection, externalId: '3' });
    expect(issue?.relations).toEqual({ parent: 'acme/app#1', blockedBy: ['acme/lib#8'] });
    expect(remaining()).toBe(0);
  });

  test('an issue with no blockers costs no extra request, and one without the fields reads nothing', async () => {
    const { provider } = github([
      exchange(
        'GET',
        '/repos/acme/app/issues/3',
        githubIssue(3, {
          parent_issue_url: null,
          issue_dependencies_summary: { total_blocked_by: 0 },
        }),
      ),
      exchange('GET', '/repos/acme/app/issues/4', githubIssue(4)),
    ]);
    const none = await provider.getIssue({ connection: githubConnection, externalId: '3' });
    expect(none?.relations).toEqual({ parent: null, blockedBy: [] });
    const unknown = await provider.getIssue({ connection: githubConnection, externalId: '4' });
    expect(unknown?.relations).toEqual({});
  });

  test('setting a parent adds the sub-issue by id, replacing any other parent', async () => {
    const { provider, sent } = github([
      exchange('GET', '/repos/acme/app/issues/3', githubIssue(3)),
      exchange('POST', '/repos/acme/app/issues/1/sub_issues', githubIssue(1)),
    ]);
    await provider.updateRelations({
      connection: githubConnection,
      externalId: '3',
      patch: { parent: { from: 'acme/app#2', to: 'acme/app#1' } },
    });
    expect(sent[1]?.body).toEqual({ sub_issue_id: 9003, replace_parent: true });
  });

  test('removing a parent and blockers deletes them, and one already gone counts as removed', async () => {
    const { provider, sent, remaining } = github([
      exchange('GET', '/repos/acme/app/issues/3', githubIssue(3)),
      exchange('DELETE', '/repos/acme/app/issues/1/sub_issue', githubIssue(1)),
      exchange('GET', '/repos/acme/app/issues/5', githubIssue(5)),
      exchange('POST', '/repos/acme/app/issues/3/dependencies/blocked_by', githubIssue(3)),
      exchange('GET', '/repos/acme/app/issues/6', githubIssue(6)),
      exchange(
        'DELETE',
        '/repos/acme/app/issues/3/dependencies/blocked_by/9006',
        { message: 'Not Found' },
        404,
      ),
    ]);
    await provider.updateRelations({
      connection: githubConnection,
      externalId: '3',
      patch: {
        parent: { from: 'acme/app#1', to: null },
        blockedBy: { add: ['acme/app#5'], remove: ['acme/app#6'] },
      },
    });
    expect(sent[1]?.body).toEqual({ sub_issue_id: 9003 });
    expect(sent[3]?.body).toEqual({ issue_id: 9005 });
    expect(remaining()).toBe(0);
  });

  test('a sub-issue GitHub refuses is reported as forbidden, which leaves sync running', async () => {
    const { provider } = github([
      exchange('GET', '/repos/acme/app/issues/3', githubIssue(3)),
      exchange(
        'POST',
        '/repos/other/app/issues/1/sub_issues',
        { message: 'Validation Failed' },
        422,
      ),
    ]);
    const write = provider.updateRelations({
      connection: githubConnection,
      externalId: '3',
      patch: { parent: { from: null, to: 'other/app#1' } },
    });
    await expect(write).rejects.toMatchObject({ kind: 'forbidden' });
  });

  test('closing as a duplicate sends the duplicate reason and the original’s id', async () => {
    const { provider, sent } = github([
      exchange('GET', '/repos/acme/app/issues/1', githubIssue(1)),
      exchange('PATCH', '/repos/acme/app/issues/3', githubIssue(3, { state: 'closed' })),
    ]);
    await provider.updateIssue({
      connection: githubConnection,
      externalId: '3',
      patch: { state: 'closed' },
      copies: [],
      duplicateOf: 'acme/app#1',
    });
    expect(sent[1]?.body).toEqual({
      state: 'closed',
      state_reason: 'duplicate',
      duplicate_issue_id: 9001,
    });
  });

  test('GitHub Enterprise Server keeps relations in Tail', () => {
    const provider = createGitHubProvider({ fetch, app: stubGitHubApp() });
    expect(
      provider.relationSupport({ ...githubConnection, baseUrl: 'https://ghe.example/api/v3' }),
    ).toEqual({ parent: null, blockedBy: null });
    expect(provider.relationSupport(githubConnection)).toEqual({
      parent: 'owner',
      blockedBy: 'instance',
    });
  });
});

describe('GitHub relation webhooks', () => {
  const parse = (event: string, payload: unknown) =>
    parseGitHubWebhook({
      headers: new Headers({ 'x-github-event': event }),
      rawBody: JSON.stringify(payload),
    });
  const repo = { full_name: 'acme/app' };

  test('a parent change pulls the sub-issue in its own repository', () => {
    expect(
      parse('sub_issues', {
        action: 'parent_issue_added',
        repository: repo,
        sub_issue: { number: 3 },
        parent_issue: { number: 1 },
      }),
    ).toEqual({ kind: 'issue', externalId: '3' });
    expect(
      parse('sub_issues', {
        action: 'sub_issue_added',
        repository: repo,
        sub_issue: { number: 3 },
        sub_issue_repo: { full_name: 'acme/other' },
      }).kind,
    ).toBe('ignored');
  });

  test('a dependency change pulls the blocked issue', () => {
    expect(
      parse('issue_dependencies', {
        action: 'blocked_by_added',
        repository: repo,
        blocked_issue: { number: 4 },
        blocking_issue: { number: 2 },
      }),
    ).toEqual({ kind: 'issue', externalId: '4' });
    expect(
      parse('issue_dependencies', {
        action: 'blocking_removed',
        repository: repo,
        blocked_issue: { number: 4 },
        blocked_issue_repo: { full_name: 'ACME/app' },
      }),
    ).toEqual({ kind: 'issue', externalId: '4' });
  });
});

const gitlabConnection = {
  baseUrl: 'https://gitlab.com',
  repo: 'group/app',
  auth: { kind: 'token' as const, token: 'glpat-x' },
};
const project = '/api/v4/projects/group%2Fapp';

function gitlabIssue(iid: number) {
  return {
    iid,
    web_url: `https://gitlab.com/group/app/-/issues/${iid}`,
    title: `Issue ${iid}`,
    description: '',
    state: 'opened',
    labels: [],
    updated_at: '2026-11-29T10:00:00Z',
  };
}

const link = (iid: number, linkType: string, id = 50 + iid) => ({
  ...gitlabIssue(iid),
  issue_link_id: id,
  link_type: linkType,
});

function gitlab(steps: Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, provider: createGitLabProvider({ fetch: replay.fetch }) };
}

describe('GitLab relations', () => {
  test('references come from web URLs, under a relative root too', () => {
    expect(
      refFromWebUrl('https://gitlab.com', 'https://gitlab.com/Group/Sub/App/-/issues/12'),
    ).toBe('group/sub/app#12');
    expect(
      refFromWebUrl('https://git.example/gitlab', 'https://git.example/gitlab/g/a/-/work_items/3'),
    ).toBe('g/a#3');
    expect(refFromWebUrl('https://gitlab.com', 'https://gitlab.com/g/a/-/merge_requests/3')).toBe(
      null,
    );
  });

  test('once blocking links are refused, the issue reads no relations and supports none', async () => {
    const { provider } = gitlab([exchange('GET', `${project}/issues/2`, gitlabIssue(2))]);
    const free = { ...gitlabConnection, unsupported: ['blockedBy'] };
    expect(provider.relationSupport(free)).toEqual({ parent: null, blockedBy: null });
    const issue = await provider.getIssue({ connection: free, externalId: '2' });
    expect(issue?.relations).toBeUndefined();
  });

  test('with blocking links the issue reads its is_blocked_by links', async () => {
    const { provider } = gitlab([
      exchange('GET', `${project}/issues/2`, gitlabIssue(2)),
      exchange('GET', `${project}/issues/2/links`, [
        link(5, 'is_blocked_by'),
        link(6, 'relates_to'),
      ]),
    ]);
    expect(provider.relationSupport(gitlabConnection)).toEqual({
      parent: null,
      blockedBy: 'instance',
    });
    const issue = await provider.getIssue({ connection: gitlabConnection, externalId: '2' });
    expect(issue?.relations).toEqual({ blockedBy: ['group/app#5'] });
  });

  test('a blocker is added as an is_blocked_by link and removed by its link id', async () => {
    const { provider, sent, remaining } = gitlab([
      exchange('GET', `${project}/issues/2/links`, []),
      exchange('POST', `${project}/issues/2/links`, { link_type: 'is_blocked_by' }),
      exchange('GET', `${project}/issues/2/links`, [link(7, 'is_blocked_by', 77)]),
      exchange('DELETE', `${project}/issues/2/links/77`, {}),
    ]);
    await provider.updateRelations({
      connection: gitlabConnection,
      externalId: '2',
      patch: { blockedBy: { add: ['group/app#5'], remove: ['group/app#7'] } },
    });
    expect(sent[1]?.body).toEqual({
      target_project_id: 'group/app',
      target_issue_iid: 5,
      link_type: 'is_blocked_by',
    });
    expect(remaining()).toBe(0);
  });

  test('a tier that stores the link as relates_to has it removed and reports unsupported', async () => {
    const { provider, remaining } = gitlab([
      exchange('GET', `${project}/issues/2/links`, [link(5, 'relates_to', 40)]),
      exchange('POST', `${project}/issues/2/links`, { link_type: 'relates_to' }),
      exchange('GET', `${project}/issues/2/links`, [
        link(5, 'relates_to', 40),
        link(5, 'relates_to', 41),
      ]),
      exchange('DELETE', `${project}/issues/2/links/41`, {}),
    ]);
    const write = provider.updateRelations({
      connection: gitlabConnection,
      externalId: '2',
      patch: { blockedBy: { add: ['group/app#5'], remove: [] } },
    });
    await expect(write).rejects.toBeInstanceOf(ProviderError);
    await expect(write).rejects.toMatchObject({ kind: 'unsupported' });
    expect(remaining()).toBe(0);
  });

  test('a tier that refuses the link outright reports unsupported, not a bad token', async () => {
    const { provider } = gitlab([
      exchange('GET', `${project}/issues/2/links`, []),
      exchange('POST', `${project}/issues/2/links`, { message: '403 Forbidden' }, 403),
    ]);
    const write = provider.updateRelations({
      connection: gitlabConnection,
      externalId: '2',
      patch: { blockedBy: { add: ['group/app#5'], remove: [] } },
    });
    await expect(write).rejects.toMatchObject({ kind: 'unsupported' });
  });
});
