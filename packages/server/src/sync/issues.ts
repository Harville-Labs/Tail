import {
  actorRef,
  type IssueId,
  merge,
  type SyncConflict,
  SyncedFields,
  type SyncSide,
  statusForSyncState,
  toSyncState,
} from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import { externalLinks, issueEvents } from '../db/schema/index.ts';
import type { ExternalIssue } from '../providers/types.ts';
import type { IssueView, NewExternalLink } from '../services/index.ts';
import { linkIssue } from '../services/sync-links.ts';
import { syncComments } from './comments.ts';
import type { SyncEnv } from './context.ts';

type LinkRow = typeof externalLinks.$inferSelect;

function localSide(issue: IssueView): SyncSide {
  return {
    fields: {
      title: issue.title,
      body: issue.body,
      state: toSyncState(issue.status),
      labels: issue.labels.map((label) => label.name),
    },
    updatedAt: issue.updatedAt,
  };
}

function linkFor(env: SyncEnv, remote: ExternalIssue): NewExternalLink {
  return {
    integrationId: env.integration.id,
    externalId: remote.externalId,
    externalNumber: remote.number,
    externalUrl: remote.url,
    baseSnapshot: remote.fields,
    externalUpdatedAt: remote.updatedAt,
  };
}

async function findLink(env: SyncEnv, where: { externalId: string } | { issueId: IssueId }) {
  const [link] = await env.db
    .select()
    .from(externalLinks)
    .where(
      and(
        eq(externalLinks.integrationId, env.integration.id),
        eq(externalLinks.kind, 'issue'),
        'externalId' in where
          ? eq(externalLinks.externalId, where.externalId)
          : eq(externalLinks.issueId, where.issueId),
      ),
    );
  return link ?? null;
}

async function labelIds(env: SyncEnv, names: readonly string[]) {
  const labels = await env.services.labels.ensure(env.actor, env.projectId, names);
  return labels.map((label) => label.id);
}

async function applyLocal(env: SyncEnv, issue: IssueView, patch: Partial<SyncedFields>) {
  await env.services.issues.update(env.actor, issue.id, {
    version: issue.version,
    ...(patch.title !== undefined && { title: patch.title }),
    ...(patch.body !== undefined && { body: patch.body }),
    ...(patch.state !== undefined && { status: statusForSyncState(patch.state, issue.status) }),
    ...(patch.labels !== undefined && { labelIds: await labelIds(env, patch.labels) }),
  });
}

async function recordConflicts(env: SyncEnv, issueId: IssueId, conflicts: SyncConflict[]) {
  if (conflicts.length === 0) return;
  await env.db.insert(issueEvents).values(
    conflicts.map((conflict) => ({
      issueId,
      actor: actorRef(env.actor),
      kind: 'sync.conflict' as const,
      payload:
        conflict.field === 'body'
          ? { field: conflict.field, winner: conflict.winner }
          : { ...conflict },
    })),
  );
}

const isEmpty = (patch: object) => Object.keys(patch).length === 0;

/** Merges a linked pair against its base and writes each side only what it is missing. */
async function reconcile(env: SyncEnv, link: LinkRow, remote: ExternalIssue): Promise<void> {
  if (!link.issueId) throw new Error(`External link ${link.id} has no issue.`);
  const issue = await env.services.issues.get(env.actor, link.issueId);
  const result = merge(SyncedFields.parse(link.baseSnapshot), localSide(issue), {
    fields: remote.fields,
    updatedAt: remote.updatedAt,
  });
  let latest = remote;
  if (!isEmpty(result.toRemote)) {
    latest = await env.provider.updateIssue({
      connection: env.connection,
      externalId: remote.externalId,
      patch: result.toRemote,
    });
  }
  if (!isEmpty(result.toLocal)) await applyLocal(env, issue, result.toLocal);
  await recordConflicts(env, issue.id, result.conflicts);
  await env.db
    .update(externalLinks)
    .set({
      baseSnapshot: result.nextBase,
      externalUrl: latest.url,
      externalUpdatedAt: latest.updatedAt,
    })
    .where(eq(externalLinks.id, link.id));
  await syncComments(env, issue.id, remote.externalId);
}

/** Pulls one external issue: merges it into its linked Tail issue, or imports it. */
export async function syncRemoteIssue(env: SyncEnv, remote: ExternalIssue): Promise<void> {
  const link = await findLink(env, { externalId: remote.externalId });
  if (link) return reconcile(env, link, remote);
  const issue = await env.services.issues.create(
    env.actor,
    env.projectId,
    {
      title: remote.fields.title,
      body: remote.fields.body,
      status: statusForSyncState(remote.fields.state, 'triage'),
      labelIds: await labelIds(env, remote.fields.labels),
    },
    { link: linkFor(env, remote) },
  );
  await syncComments(env, issue.id, remote.externalId);
}

/** Pushes one Tail issue: merges it with its linked external issue, or creates one. */
export async function pushLocalIssue(env: SyncEnv, issueId: IssueId): Promise<void> {
  const link = await findLink(env, { issueId });
  if (link) {
    const remote = await env.provider.getIssue({
      connection: env.connection,
      externalId: link.externalId,
    });
    if (remote) await reconcile(env, link, remote);
    return;
  }
  if (!env.integration.pushNewIssues) return;
  const issue = await env.services.issues.get(env.actor, issueId);
  const remote = await env.provider.createIssue({
    connection: env.connection,
    fields: localSide(issue).fields,
  });
  await env.db.transaction((tx) => linkIssue(tx, env.jobs, issueId, linkFor(env, remote)));
  await syncComments(env, issueId, remote.externalId);
}
