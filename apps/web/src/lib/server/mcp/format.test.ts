import { describe, expect, test } from 'bun:test';
import type { IssueId, ProjectId } from '@tail/domain';
import { statusRef } from '@tail/domain/testing';
import type { ExternalLinkView, IssueView } from '@tail/server';
import { issueOutput, milestonesOutput } from './format.ts';

const at = new Date('2026-11-29T12:00:00Z');
const issue: IssueView = {
  id: 'issue' as IssueId,
  projectId: 'project' as ProjectId,
  key: 'TAIL-5',
  number: 5,
  title: 'Crash on save',
  body: '',
  status: { ...statusRef('In review'), color: '#12a594' },
  priority: 'none',
  type: 'bug',
  assignee: null,
  reporter: null,
  reporterEmail: null,
  intakeMeta: null,
  externalAuthor: null,
  source: 'github',
  version: 3,
  createdAt: at,
  updatedAt: at,
  closedAt: null,
  labels: [],
  milestone: null,
  dueDate: null,
  estimate: null,
  parent: null,
  subIssues: { closed: 0, total: 0 },
  blocked: false,
  cycle: null,
};

const synced: ExternalLinkView = {
  provider: 'github',
  kind: 'issue',
  state: null,
  repo: 'acme/app',
  externalNumber: 5,
  externalUrl: 'https://github.com/acme/app/issues/5',
  title: null,
  closesIssue: null,
  externalAssignees: [],
};

describe('issueOutput', () => {
  test('names synced issues and pull or merge requests with their state', () => {
    const output = issueOutput(
      issue,
      [],
      [
        synced,
        {
          ...synced,
          kind: 'pull_request',
          state: 'open',
          externalNumber: 6,
          externalUrl: 'https://github.com/acme/app/pull/6',
          title: 'Stop the crash',
          closesIssue: true,
        },
        {
          ...synced,
          provider: 'gitlab',
          kind: 'merge_request',
          state: 'merged',
          externalNumber: 2,
          externalUrl: 'https://gitlab.com/acme/app/-/merge_requests/2',
          title: 'Notes',
          closesIssue: false,
        },
      ],
    );
    expect(output.text.split('\n').slice(5, 8)).toEqual([
      'Synced with github acme/app: https://github.com/acme/app/issues/5',
      'Pull request acme/app#6 (open, closes this issue): Stop the crash https://github.com/acme/app/pull/6',
      'Merge request acme/app#2 (merged): Notes https://gitlab.com/acme/app/-/merge_requests/2',
    ]);
    expect(output.data.issue).toMatchObject({
      externalLinks: [
        { kind: 'issue' },
        { kind: 'pull_request', state: 'open', closesIssue: true },
        { kind: 'merge_request', state: 'merged' },
      ],
    });
  });

  test('names the provider assignees Tail keeps without mapping', () => {
    const output = issueOutput(issue, [], [{ ...synced, externalAssignees: ['carol', 'dave'] }]);
    expect(output.text).toContain(
      'Synced with github acme/app: https://github.com/acme/app/issues/5; also assigned there to @carol, @dave',
    );
  });
});

describe('planning fields', () => {
  test('an issue shows its milestone, due date, and estimate', () => {
    const output = issueOutput({
      ...issue,
      milestone: {
        id: 'm' as never,
        title: 'v1.0',
        state: 'open',
        dueDate: '2026-12-01',
      },
      dueDate: '2026-11-30',
      estimate: 3,
    });
    expect(output.text.split('\n')[4]).toBe('Milestone: v1.0 · Due: 2026-11-30 · Estimate: 3 pts');
    expect(output.data.issue).toMatchObject({
      milestone: 'v1.0',
      dueDate: '2026-11-30',
      estimate: 3,
    });
  });

  test('milestones list their state, due date, and progress', () => {
    const output = milestonesOutput('TAIL', [
      {
        id: 'm' as never,
        projectId: 'project' as ProjectId,
        title: 'v1.0',
        description: '',
        dueDate: '2026-12-01',
        state: 'open',
        createdAt: at,
        updatedAt: at,
        progress: { total: 4, closed: 1, points: { total: 8, closed: 3 } },
      },
    ]);
    expect(output.text).toBe(
      'TAIL milestones, open first:\nv1.0 [open, due 2026-12-01] 1 of 4 issues closed, 3 pts of 8 pts',
    );
  });
});
