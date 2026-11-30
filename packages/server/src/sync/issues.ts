import {
  closeReasonOf,
  IssueId,
  localAssignees,
  merge,
  mergeRelations,
  normalizeLabels,
  type RelationConflict,
  type SyncConflict,
  SyncedFields,
  SyncedRelations,
  type SyncSide,
  sameCopies,
  shouldImport,
  statusForSyncState,
  syncStateOf,
  toWorkflow,
  type UserId,
} from '@tail/domain';
import { and, asc, eq, ne, not } from 'drizzle-orm';
import { externalLinks, issueSyncTargets, issues } from '../db/schema/index.ts';
import type { ExternalIssue } from '../providers/types.ts';
import { recordActivity } from '../services/activity.ts';
import type { IssueView, NewExternalLink } from '../services/index.ts';
import { linkIssue, unlinkedSinceChosen } from '../services/sync-links.ts';
import { assignableLogin, mapAssignees } from './assignees.ts';
import { carriedFields, creatableFields, rememberUnsupported } from './carried.ts';
import { syncComments } from './comments.ts';
import type { SyncEnv } from './context.ts';
import { settleGone } from './issue-gone.ts';
import { syncLabelsOnce } from './labels.ts';
import { localMilestoneFor, remoteMilestoneFor } from './milestones.ts';
import {
  applyLocalRelations,
  duplicateRef,
  localRelations,
  relationSupportFor,
  remoteRelations,
  sameRelations,
  writeRelations,
} from './relations.ts';

type LinkRow = typeof externalLinks.$inferSelect;

/** How many times one sync re-merges when the provider changed under it. */
const MAX_REMERGES = 2;

/** Tail's side of the merge. `assignees` is what this repository should list: see `localAssignees`. */
function localSide(issue: IssueView, assignees: string[]): SyncSide {
  return {
    fields: {
      title: issue.title,
      body: issue.body,
      state: syncStateOf(issue.status),
      closeReason: closeReasonOf(issue.status),
      labels: issue.labels.map((label) => label.name),
      milestone: issue.milestone?.title ?? null,
      dueDate: issue.dueDate,
      estimate: issue.estimate,
      assignees,
      type: issue.type,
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

/** The URLs of the issue's copies in the project's other repositories, oldest link first. */
async function copiesOf(env: SyncEnv, issueId: IssueId): Promise<string[]> {
  const rows = await env.db
    .select({ url: externalLinks.externalUrl })
    .from(externalLinks)
    .where(
      and(
        eq(externalLinks.issueId, issueId),
        eq(externalLinks.kind, 'issue'),
        ne(externalLinks.integrationId, env.integration.id),
      ),
    )
    .orderBy(asc(externalLinks.createdAt), asc(externalLinks.externalUrl));
  return rows.map((row) => row.url);
}

async function labelIds(env: SyncEnv, names: readonly string[]) {
  const labels = await env.services.labels.ensure(env.actor, env.projectId, names);
  return labels.map((label) => label.id);
}

async function workflow(env: SyncEnv) {
  return toWorkflow(await env.services.statuses.list(env.actor, env.projectId));
}

async function applyLocal(
  env: SyncEnv,
  issue: IssueView,
  remote: ExternalIssue,
  patch: Partial<SyncedFields>,
  assigneeId: UserId | null | undefined,
) {
  const closing = patch.state !== undefined || patch.closeReason !== undefined;
  const status = closing
    ? statusForSyncState(
        await workflow(env),
        patch.state ?? syncStateOf(issue.status),
        issue.status,
        patch.closeReason ?? null,
      )
    : undefined;
  const milestone =
    patch.milestone === undefined || patch.milestone === null
      ? patch.milestone
      : await localMilestoneFor(env, remote.milestoneId, patch.milestone);
  await env.services.issues.update(env.actor, issue.id, {
    version: issue.version,
    ...(patch.title !== undefined && { title: patch.title }),
    ...(patch.body !== undefined && { body: patch.body }),
    ...(patch.type != null && { type: patch.type }),
    ...(assigneeId !== undefined && { assigneeId }),
    ...(status && { status: status.id }),
    ...(patch.labels !== undefined && { labelIds: await labelIds(env, patch.labels) }),
    ...(milestone !== undefined && { milestone }),
    ...(patch.dueDate !== undefined && { dueDate: patch.dueDate }),
    ...(patch.estimate !== undefined && { estimate: patch.estimate }),
  });
}

/** The provider's id for the milestone a patch sets, linking or creating its copy. */
async function milestoneIdFor(env: SyncEnv, patch: Partial<SyncedFields>) {
  if (patch.milestone === undefined) return undefined;
  return patch.milestone === null ? null : remoteMilestoneFor(env, patch.milestone);
}

async function recordConflicts(
  env: SyncEnv,
  issueId: IssueId,
  conflicts: (SyncConflict | RelationConflict)[],
) {
  if (conflicts.length === 0) return;
  await env.db.transaction(async (tx) => {
    for (const conflict of conflicts) {
      await recordActivity(tx, env, {
        projectId: env.projectId,
        issueId,
        actor: env.actor,
        kind: 'sync.conflict',
        payload:
          conflict.field === 'body'
            ? { field: conflict.field, winner: conflict.winner }
            : { ...conflict },
      });
    }
  });
}

const isEmpty = (patch: object) => Object.keys(patch).length === 0;

const sameLabels = (base: readonly string[], ...sides: (readonly string[])[]) =>
  sides.every((side) => normalizeLabels(side).join('\n') === normalizeLabels(base).join('\n'));

const sameRemote = (a: ExternalIssue, b: ExternalIssue) =>
  a.updatedAt.getTime() === b.updatedAt.getTime() &&
  JSON.stringify(a.fields) === JSON.stringify(b.fields) &&
  sameRelations(a, b);

const reread = (env: SyncEnv, externalId: string) =>
  env.provider.getIssue({ connection: env.connection, externalId });

/**
 * Merges a linked pair against its base and writes each side only what it is missing. Before
 * writing a remote copy that may be stale, and again after writing, it re-reads the provider;
 * if someone changed the issue there in between, it merges again from the newer copy, so the
 * clash is resolved and recorded instead of overwritten. A copy older than the one the base was
 * taken from, such as a listing fetched before Tail's own push landed, holds no change and is
 * skipped; merged against the newer base it would read as a provider edit undoing Tail's.
 * Returns whether Tail changed.
 */
async function reconcile(
  env: SyncEnv,
  link: LinkRow,
  remote: ExternalIssue,
  options: { fresh: boolean; remerges?: number },
): Promise<boolean> {
  if (!link.issueId) throw new Error(`External link ${link.id} has no issue.`);
  if (link.externalUpdatedAt && remote.updatedAt < link.externalUpdatedAt) return false;
  const remerges = options.remerges ?? 0;
  const base = SyncedFields.parse(link.baseSnapshot);
  const fields = carriedFields(env, remote.fields);
  if (fields.milestone !== null && fields.milestone !== base.milestone) {
    await localMilestoneFor(env, remote.milestoneId, fields.milestone);
  }
  let issue = await env.services.issues.get(env.actor, link.issueId);
  const labelsMoved = !sameLabels(
    base.labels,
    issue.labels.map((label) => label.name),
    fields.labels,
  );
  if (labelsMoved && (await syncLabelsOnce(env))) {
    issue = await env.services.issues.get(env.actor, link.issueId);
  }
  const current = { assigneeId: issue.assignee?.id ?? null, login: null as string | null };
  current.login = await assignableLogin(env, current.assigneeId);
  const local = localSide(issue, localAssignees(current.login, link.unmatchedAssignees));
  const result = merge(base, local, { fields, updatedAt: remote.updatedAt });
  const support = relationSupportFor(env);
  const relationBase = SyncedRelations.parse(link.baseSnapshot);
  const localRead = await localRelations(env, issue.id, support);
  const remoteRead = await remoteRelations(env, remote, support);
  const relations = mergeRelations(
    relationBase,
    { relations: localRead, updatedAt: issue.updatedAt },
    { relations: remoteRead, updatedAt: remote.updatedAt },
  );
  const copies = await copiesOf(env, issue.id);
  const toRemote =
    result.toRemote.body === undefined && !sameCopies(remote.copies, copies)
      ? { ...result.toRemote, body: result.nextBase.body }
      : result.toRemote;
  const writes = !isEmpty(toRemote) || !isEmpty(relations.toRemote);
  if (writes && !options.fresh) {
    const current = await reread(env, remote.externalId);
    if (!current) {
      await settleGone(env, link);
      return true;
    }
    if (!sameRemote(current, remote)) {
      return reconcile(env, link, current, { fresh: true, remerges });
    }
  }
  let latest = remote;
  if (!isEmpty(toRemote)) {
    const milestoneId = await milestoneIdFor(env, toRemote);
    const duplicateOf = toRemote.state === 'closed' ? await duplicateRef(env, issue.id) : undefined;
    latest = await env.provider.updateIssue({
      connection: env.connection,
      externalId: remote.externalId,
      patch: toRemote,
      copies,
      ...(milestoneId !== undefined && { milestoneId }),
      ...(duplicateOf && { duplicateOf }),
    });
    await rememberUnsupported(env, toRemote, latest.fields);
  }
  const relationNext = await writeRelations(env, remote, remoteRead, relations, relationBase);
  const settled = fields.assignees === undefined ? undefined : result.nextBase.assignees;
  const people = settled === undefined ? null : await mapAssignees(env, settled, current);
  const assigneeId =
    people && people.assigneeId !== current.assigneeId ? people.assigneeId : undefined;
  if (!isEmpty(result.toLocal) || assigneeId !== undefined) {
    await applyLocal(env, issue, remote, result.toLocal, assigneeId);
  }
  if (!isEmpty(relations.toLocal)) {
    await applyLocalRelations(env, issue.id, localRead, relations.toLocal);
  }
  if (remote.author && !issue.externalAuthor && issue.source === env.integration.provider) {
    await env.services.issues.attributeExternal(env.actor, issue.id, remote.author);
  }
  await recordConflicts(env, issue.id, [...result.conflicts, ...relations.conflicts]);
  await env.db
    .update(externalLinks)
    .set({
      baseSnapshot: {
        ...result.nextBase,
        ...(support.parent && { parent: relationNext.parent }),
        ...(support.blockedBy && { blockedBy: relationNext.blockedBy }),
      },
      externalUrl: latest.url,
      externalUpdatedAt: latest.updatedAt,
      ...(people && { unmatchedAssignees: people.unmatched }),
    })
    .where(eq(externalLinks.id, link.id));
  const imported = await syncComments(env, issue.id, remote.externalId);
  const changed =
    !isEmpty(result.toLocal) ||
    assigneeId !== undefined ||
    !isEmpty(relations.toLocal) ||
    imported > 0;
  if (!writes || remerges >= MAX_REMERGES) return changed;
  const after = await reread(env, remote.externalId);
  if (!after || sameRemote(after, latest)) return changed;
  const updated = await findLink(env, { externalId: remote.externalId });
  if (!updated) return changed;
  const again = await reconcile(env, updated, after, { fresh: true, remerges: remerges + 1 });
  return again || changed;
}

/** The Tail issue a marked provider issue was created from, when it is not linked yet. */
async function markedIssue(env: SyncEnv, remote: ExternalIssue): Promise<IssueId | null> {
  const id = IssueId.safeParse(remote.tailId);
  if (!id.success) return null;
  const [row] = await env.db
    .select({ id: issues.id })
    .from(issues)
    .where(and(eq(issues.id, id.data), eq(issues.projectId, env.projectId)));
  if (!row || (await findLink(env, { issueId: row.id }))) return null;
  return row.id;
}

/**
 * Links an existing pair, then merges it, so Tail edits made since the create are pushed. The
 * provider's assignees other than Tail's are kept, so the merge doesn't read them as removed.
 */
async function adopt(env: SyncEnv, issueId: IssueId, remote: ExternalIssue): Promise<boolean> {
  const issue = await env.services.issues.get(env.actor, issueId);
  const login = await assignableLogin(env, issue.assignee?.id ?? null);
  const unmatchedAssignees = (remote.fields.assignees ?? []).filter((name) => name !== login);
  await env.db.transaction((tx) =>
    linkIssue(tx, env.jobs, issueId, { ...linkFor(env, remote), unmatchedAssignees }),
  );
  const link = await findLink(env, { issueId });
  if (!link) throw new Error(`Linking issue ${issueId} left no link.`);
  return reconcile(env, link, remote, { fresh: true });
}

/**
 * Pulls one external issue: merges it into its linked Tail issue, links it to the Tail issue
 * its marker names, or imports it when the import scope covers it. Returns whether Tail changed.
 */
export async function syncRemoteIssue(
  env: SyncEnv,
  remote: ExternalIssue,
  options: { fresh: boolean } = { fresh: true },
): Promise<boolean> {
  const link = await findLink(env, { externalId: remote.externalId });
  if (link) return reconcile(env, link, remote, options);
  const marked = await markedIssue(env, remote);
  if (marked) return adopt(env, marked, remote);
  const scope = { state: remote.fields.state, updatedAt: remote.updatedAt };
  if (!shouldImport(env.importRule, scope)) return false;
  const statuses = await workflow(env);
  const fields = carriedFields(env, remote.fields);
  const people =
    fields.assignees === undefined
      ? null
      : await mapAssignees(env, fields.assignees, { assigneeId: null, login: null });
  const issue = await env.services.issues.create(
    env.actor,
    env.projectId,
    {
      title: fields.title,
      body: fields.body,
      status: statusForSyncState(
        statuses,
        fields.state,
        statuses.defaults.triage,
        fields.closeReason ?? null,
      ).id,
      labelIds: await labelIds(env, fields.labels),
      ...(fields.milestone !== null && {
        milestone: await localMilestoneFor(env, remote.milestoneId, fields.milestone),
      }),
      ...(fields.dueDate != null && { dueDate: fields.dueDate }),
      ...(fields.estimate != null && { estimate: fields.estimate }),
      ...(fields.type != null && { type: fields.type }),
      ...(people?.assigneeId && { assigneeId: people.assigneeId }),
      ...(remote.author && { externalAuthor: remote.author }),
    },
    { link: { ...linkFor(env, remote), unmatchedAssignees: people?.unmatched ?? [] } },
  );
  if (remote.fields.type === null) await agreeOnImportedType(env, issue);
  await syncComments(env, issue.id, remote.externalId);
  return true;
}

/**
 * A provider issue with no type Tail knows gets Tail's default type, which stays in Tail: the
 * base takes it, so the provider issue isn't given a type nobody chose, and a later Tail change
 * of type reads as a change and is pushed. A base of no type would match any Tail type.
 */
async function agreeOnImportedType(env: SyncEnv, issue: IssueView): Promise<void> {
  const link = await findLink(env, { issueId: issue.id });
  if (!link) return;
  await env.db
    .update(externalLinks)
    .set({ baseSnapshot: { ...(link.baseSnapshot as object), type: issue.type } })
    .where(eq(externalLinks.id, link.id));
}

/** Pulls the issue a webhook named, or settles its link when the provider no longer has it. */
export async function pullRemoteIssue(env: SyncEnv, externalId: string): Promise<void> {
  const remote = await reread(env, externalId);
  if (remote) {
    await syncRemoteIssue(env, remote);
    return;
  }
  const link = await findLink(env, { externalId });
  if (link) await settleGone(env, link);
}

/**
 * Whether the issue was chosen for this repository and not unlinked from it since, so a push
 * may create it there.
 */
async function isTarget(env: SyncEnv, issueId: IssueId): Promise<boolean> {
  const [row] = await env.db
    .select({ issueId: issueSyncTargets.issueId })
    .from(issueSyncTargets)
    .where(
      and(
        eq(issueSyncTargets.issueId, issueId),
        eq(issueSyncTargets.integrationId, env.integration.id),
        not(unlinkedSinceChosen()),
      ),
    );
  return row !== undefined;
}

/**
 * Pushes one Tail issue: merges it with its linked external issue, or creates one when the
 * issue was chosen for this repository. Before creating, it looks for an issue carrying this
 * issue's marker, which a create that succeeded just before a crash left behind, and links that
 * one instead.
 */
export async function pushLocalIssue(env: SyncEnv, issueId: IssueId): Promise<void> {
  const link = await findLink(env, { issueId });
  if (link) {
    const remote = await reread(env, link.externalId);
    if (remote) await reconcile(env, link, remote, { fresh: true });
    else await settleGone(env, link);
    return;
  }
  if (!(await isTarget(env, issueId))) return;
  const recent = await env.provider.listRecentIssues({ connection: env.connection });
  const existing = recent.find((remote) => remote.tailId === issueId);
  if (existing) {
    const taken = await findLink(env, { externalId: existing.externalId });
    if (!taken) await adopt(env, issueId, existing);
    return;
  }
  const issue = await env.services.issues.get(env.actor, issueId);
  const login = await assignableLogin(env, issue.assignee?.id ?? null);
  const fields = creatableFields(env, localSide(issue, localAssignees(login, [])).fields);
  const remote = await env.provider.createIssue({
    connection: env.connection,
    fields,
    tailId: issueId,
    copies: await copiesOf(env, issueId),
    milestoneId: fields.milestone === null ? null : await remoteMilestoneFor(env, fields.milestone),
  });
  await rememberUnsupported(env, fields, remote.fields);
  await adopt(env, issueId, remote);
}
