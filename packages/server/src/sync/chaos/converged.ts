import {
  type IntegrationId,
  normalizeLabels,
  type ProjectId,
  type SyncedFields,
  toSyncState,
  type UserActor,
} from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { comments, externalLinks, issues } from '../../db/schema/index.ts';
import type { Services } from '../../services/index.ts';
import type { FakeProvider } from '../fake-provider.ts';

const show = (f: SyncedFields) =>
  JSON.stringify([f.title, f.body, f.state, normalizeLabels(f.labels)]);

/**
 * Every way Tail and the provider still disagree, as readable lines; empty when converged.
 * Converged means: each side's issues pair up one to one through a link, each pair has the same
 * synced fields and the same comments, nothing is duplicated, and every pull request that
 * closes a linked issue is linked to it.
 */
export async function divergence(input: {
  db: Database;
  services: Services;
  owner: UserActor;
  projectId: ProjectId;
  integrationId: IntegrationId;
  fake: FakeProvider;
  /** Remote issues Tail should hold: by default all of them. */
  expectImported?: (fields: SyncedFields) => boolean;
}): Promise<string[]> {
  const { db, services, owner, fake } = input;
  const problems: string[] = [];
  const tailIssues = await db
    .select({ id: issues.id, number: issues.number, title: issues.title })
    .from(issues)
    .where(eq(issues.projectId, input.projectId));
  const links = await db
    .select()
    .from(externalLinks)
    .where(eq(externalLinks.integrationId, input.integrationId));
  const issueLinks = links.filter((link) => link.kind === 'issue');
  const byIssue = new Map(issueLinks.map((link) => [link.issueId, link]));
  const byExternal = new Map(issueLinks.map((link) => [link.externalId, link]));

  for (const remote of fake.issues.values()) {
    if (!byExternal.has(remote.externalId) && (input.expectImported?.(remote.fields) ?? true)) {
      problems.push(`[not imported] remote #${remote.externalId} "${remote.fields.title}" has no Tail issue`);
    }
  }
  const titles = new Map<string, number>();
  for (const remote of fake.issues.values()) {
    titles.set(remote.fields.title, (titles.get(remote.fields.title) ?? 0) + 1);
  }
  for (const [title, count] of titles) {
    if (count > 1) problems.push(`[duplicate remote] remote has ${count} issues titled "${title}"`);
  }

  const tailTitles = new Map<string, number>();
  for (const issue of tailIssues) {
    tailTitles.set(issue.title, (tailTitles.get(issue.title) ?? 0) + 1);
  }
  for (const [title, count] of tailTitles) {
    if (count > 1) problems.push(`[duplicate Tail] Tail has ${count} issues titled "${title}"`);
  }

  for (const issue of tailIssues) {
    const link = byIssue.get(issue.id);
    if (!link) {
      problems.push(`[not pushed] Tail issue #${issue.number} has no remote issue`);
      continue;
    }
    const remote = fake.issues.get(link.externalId);
    if (!remote) {
      problems.push(`[dangling link] Tail issue #${issue.number} links to missing remote #${link.externalId}`);
      continue;
    }
    const view = await services.issues.get(owner, issue.id);
    const local: SyncedFields = {
      title: view.title,
      body: view.body,
      state: toSyncState(view.status),
      labels: normalizeLabels(view.labels.map((label) => label.name)),
    };
    const theirs = remote.fields;
    if (show(local) !== show(theirs)) {
      problems.push(`[fields differ] Tail #${issue.number} ${show(local)} != remote #${remote.externalId} ${show(theirs)}`);
    }
    const localComments = (await services.comments.list(owner, issue.id)).map((c) => c.body).sort();
    const remoteComments = (fake.comments.get(remote.externalId) ?? []).map((c) => c.body).sort();
    if (JSON.stringify(localComments) !== JSON.stringify(remoteComments)) {
      problems.push(
        `[comments differ] Tail #${issue.number} comments ${JSON.stringify(localComments)} != remote ${JSON.stringify(remoteComments)}`,
      );
    }
  }

  const commentRows = await db
    .select({ id: comments.id })
    .from(comments)
    .innerJoin(issues, eq(issues.id, comments.issueId))
    .where(eq(issues.projectId, input.projectId));
  const commentLinks = links.filter((link) => link.kind === 'comment');
  if (commentLinks.length !== commentRows.length) {
    problems.push(`[comment links] ${commentRows.length} Tail comments but ${commentLinks.length} comment links`);
  }

  for (const pr of fake.pullRequests.values()) {
    const closes = /closes #(\d+)/i.exec(pr.body)?.[1];
    const target = closes ? byExternal.get(closes) : undefined;
    if (!target?.issueId) continue;
    const [linked] = await db
      .select({ id: externalLinks.id })
      .from(externalLinks)
      .where(
        and(
          eq(externalLinks.kind, 'pull_request'),
          eq(externalLinks.externalId, pr.externalId),
          eq(externalLinks.issueId, target.issueId),
        ),
      );
    if (!linked) problems.push(`[pull request] pull request #${pr.number} is not linked to remote #${closes}`);
  }
  return problems;
}
