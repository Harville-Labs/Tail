import { describe, expect, test } from 'bun:test';
import { SOURCES, type Source } from '@tail/domain';
import { describeOrigin, type OriginLink } from './issue-origin.ts';

const ada = { name: 'Ada Lovelace' };
const issue = (source: Source, reporter: { name: string } | null = ada, reporterEmail = null) => ({
  source,
  reporter,
  reporterEmail,
  externalAuthor: null,
});
const githubIssue: OriginLink = {
  provider: 'github',
  kind: 'issue',
  repo: 'acme/web',
  externalNumber: 412,
  externalUrl: 'https://github.com/acme/web/issues/412',
};
const githubPull: OriginLink = {
  ...githubIssue,
  kind: 'pull_request',
  externalNumber: 9,
  externalUrl: 'https://github.com/acme/web/pull/9',
};
const gitlabIssue: OriginLink = {
  provider: 'gitlab',
  kind: 'issue',
  repo: 'acme/api',
  externalNumber: 7,
  externalUrl: 'https://gitlab.com/acme/api/-/issues/7',
};

describe('issue origin', () => {
  test('a user who filed in Tail opened it, with no channel named', () => {
    expect(describeOrigin(issue('web'), [])).toEqual({
      text: 'Ada Lovelace opened this',
      link: null,
    });
  });

  test('API, MCP, Slack, and Discord issues name the reporter and the channel', () => {
    expect(describeOrigin(issue('api'), []).text).toBe('Ada Lovelace opened this through the API');
    expect(describeOrigin(issue('mcp'), []).text).toBe('Ada Lovelace opened this through MCP');
    expect(describeOrigin(issue('slack'), []).text).toBe('Ada Lovelace opened this from Slack');
    expect(describeOrigin(issue('discord'), []).text).toBe('Ada Lovelace opened this from Discord');
  });

  test('a reporter who left is a former member', () => {
    expect(describeOrigin(issue('web', null), []).text).toBe('A former member opened this');
  });

  test('a feedback form issue shows the reporter email only when it is visible', () => {
    expect(
      describeOrigin({ ...issue('intake', null), reporterEmail: 'sam@example.com' }, []),
    ).toEqual({ text: 'sam@example.com sent this through a feedback form', link: null });
    expect(describeOrigin(issue('intake', null), []).text).toBe('Sent through a feedback form');
  });

  test('an import names who opened it on the provider, with their profile', () => {
    const octocat = { name: 'octocat', url: 'https://github.com/octocat' };
    const imported = { ...issue('github', null), externalAuthor: octocat };
    expect(describeOrigin(imported, [githubIssue])).toEqual({
      text: 'Imported from GitHub issue',
      link: { label: 'acme/web#412', url: githubIssue.externalUrl },
      author: octocat,
    });
    expect(describeOrigin(imported, []).author).toEqual(octocat);
    expect(describeOrigin(issue('github', null), [githubIssue]).author).toBeUndefined();
  });

  test('a GitHub import links its GitHub issue, not a linked pull request', () => {
    expect(describeOrigin(issue('github', null), [githubPull, githubIssue])).toEqual({
      text: 'Imported from GitHub issue',
      link: { label: 'acme/web#412', url: 'https://github.com/acme/web/issues/412' },
    });
  });

  test('a GitLab import links its GitLab issue', () => {
    expect(describeOrigin(issue('gitlab', null), [githubIssue, gitlabIssue])).toEqual({
      text: 'Imported from GitLab issue',
      link: { label: 'acme/api#7', url: 'https://gitlab.com/acme/api/-/issues/7' },
    });
  });

  test('an import whose link is gone still names the provider', () => {
    expect(describeOrigin(issue('github', null), [])).toEqual({
      text: 'Imported from GitHub',
      link: null,
    });
    expect(describeOrigin(issue('gitlab', null), [githubIssue]).text).toBe('Imported from GitLab');
  });

  test('no source falls back to the feedback form text', () => {
    for (const source of SOURCES) {
      const text = describeOrigin(issue(source), [githubIssue, gitlabIssue]).text;
      expect(text).not.toBe('');
      if (source !== 'intake') expect(text).not.toContain('feedback form');
    }
  });
});
