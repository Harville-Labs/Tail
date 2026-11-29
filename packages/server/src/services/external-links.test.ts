import { describe, expect, test } from 'bun:test';
import { externalLinks, integrations } from '../db/schema/index.ts';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { NotFoundError } from './errors.ts';

describe.skipIf(!testDatabaseUrl)('external links', () => {
  const t = useTestDatabase();

  test('lists the provider issues and pull requests linked to an issue, to readers only', async () => {
    const env = t();
    const owner = await createUser(env.db);
    const stranger = await createUser(env.db);
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    const issue = await env.services.issues.create(owner, project.id, { title: 'Linked' });
    expect(await env.services.externalLinks.listForIssue(owner, issue.id)).toEqual([]);

    const [integration] = await env.db
      .insert(integrations)
      .values({
        projectId: project.id,
        provider: 'github',
        baseUrl: 'https://api.github.com',
        repo: 'acme/app',
        tokenCiphertext: 'x',
        webhookSecretCiphertext: 'x',
      })
      .returning();
    if (!integration) throw new Error('Inserting the integration returned no row.');
    await env.db.insert(externalLinks).values({
      integrationId: integration.id,
      kind: 'issue',
      issueId: issue.id,
      externalId: '901',
      externalNumber: 7,
      externalUrl: 'https://github.com/acme/app/issues/7',
    });
    await env.db.insert(externalLinks).values({
      integrationId: integration.id,
      kind: 'pull_request',
      issueId: issue.id,
      externalId: '12',
      externalNumber: 12,
      externalUrl: 'https://github.com/acme/app/pull/12',
      title: 'Fix the crash',
      pullRequestState: 'merged',
      closesIssue: true,
    });

    expect(await env.services.externalLinks.listForIssue(owner, issue.id)).toEqual([
      {
        provider: 'github',
        kind: 'issue',
        state: null,
        repo: 'acme/app',
        externalNumber: 7,
        externalUrl: 'https://github.com/acme/app/issues/7',
        title: null,
        closesIssue: null,
      },
      {
        provider: 'github',
        kind: 'pull_request',
        state: 'merged',
        repo: 'acme/app',
        externalNumber: 12,
        externalUrl: 'https://github.com/acme/app/pull/12',
        title: 'Fix the crash',
        closesIssue: true,
      },
    ]);
    await expect(env.services.externalLinks.listForIssue(stranger, issue.id)).rejects.toThrow(
      NotFoundError,
    );
  });
});
