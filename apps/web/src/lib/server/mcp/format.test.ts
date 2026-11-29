import { describe, expect, test } from 'bun:test';
import type { IssueId, ProjectId } from '@tail/domain';
import { statusRef } from '@tail/domain/testing';
import type { ExternalLinkView, IssueView } from '@tail/server';
import { issueOutput } from './format.ts';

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
  externalAuthor: null,
  source: 'github',
  version: 3,
  createdAt: at,
  updatedAt: at,
  closedAt: null,
  labels: [],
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
    expect(output.text.split('\n').slice(4, 7)).toEqual([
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
});
