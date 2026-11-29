import {
  closeReasonOf,
  type ImportRule,
  type IntegrationId,
  normalizeLabels,
  type ProjectId,
  type RemoteFields,
  type SyncedFields,
  shouldImport,
  syncStateOf,
  type UserActor,
} from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { externalLinks, issueEvents, issues } from '../../db/schema/index.ts';
import type { Services } from '../../services/index.ts';
import type { FakeProvider } from '../fake-provider.ts';

const show = (f: RemoteFields) =>
  JSON.stringify([
    f.title,
    f.body,
    f.state,
    f.closeReason,
    normalizeLabels(f.labels),
    f.milestone,
    f.dueDate,
    f.estimate,
  ]);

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
  /** Unlinked remote issues Tail should hold: those the import scope covers. */
  importRule: ImportRule;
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
    const covered = shouldImport(input.importRule, {
      state: remote.fields.state,
      updatedAt: remote.updatedAt,
    });
    if (!byExternal.has(remote.externalId) && covered) {
      problems.push(
        `[not imported] remote #${remote.externalId} "${remote.fields.title}" has no Tail issue`,
      );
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

  const unlinked = new Set(
    (
      await db
        .select({ issueId: issueEvents.issueId })
        .from(issueEvents)
        .innerJoin(issues, eq(issues.id, issueEvents.issueId))
        .where(and(eq(issues.projectId, input.projectId), eq(issueEvents.kind, 'sync.unlinked')))
    ).map((row) => row.issueId),
  );
  let linkedComments = 0;
  for (const issue of tailIssues) {
    const link = byIssue.get(issue.id);
    if (!link) {
      if (!unlinked.has(issue.id)) {
        problems.push(`[not pushed] Tail issue #${issue.number} has no remote issue`);
      }
      continue;
    }
    const remote = fake.issues.get(link.externalId);
    if (!remote) {
      problems.push(
        `[dangling link] Tail issue #${issue.number} links to missing remote #${link.externalId}`,
      );
      continue;
    }
    const view = await services.issues.get(owner, issue.id);
    const local: SyncedFields = {
      title: view.title,
      body: view.body,
      state: syncStateOf(view.status),
      closeReason: closeReasonOf(view.status),
      labels: normalizeLabels(view.labels.map((label) => label.name)),
      milestone: view.milestone?.title ?? null,
      dueDate: view.dueDate,
      estimate: view.estimate,
    };
    const theirs = remote.fields;
    if (show(local) !== show(theirs)) {
      problems.push(
        `[fields differ] Tail #${issue.number} ${show(local)} != remote #${remote.externalId} ${show(theirs)}`,
      );
    }
    const localList = await services.comments.list(owner, issue.id);
    linkedComments += localList.length;
    const localComments = localList.map((c) => c.body).sort();
    const remoteComments = (fake.comments.get(remote.externalId) ?? []).map((c) => c.body).sort();
    if (JSON.stringify(localComments) !== JSON.stringify(remoteComments)) {
      problems.push(
        `[comments differ] Tail #${issue.number} comments ${JSON.stringify(localComments)} != remote ${JSON.stringify(remoteComments)}`,
      );
    }
  }

  const commentLinks = links.filter((link) => link.kind === 'comment');
  if (commentLinks.length !== linkedComments) {
    problems.push(
      `[comment links] ${linkedComments} comments on linked issues but ${commentLinks.length} comment links`,
    );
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
    if (!linked)
      problems.push(`[pull request] pull request #${pr.number} is not linked to remote #${closes}`);
  }
  return problems;
}
