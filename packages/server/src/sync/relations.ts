import {
  type IssueId,
  type IssueRef,
  issueRef,
  type RelationMergeResult,
  refChanges,
  type SyncedRelations,
} from '@tail/domain';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { externalLinks, integrations, issueRelations, issues } from '../db/schema/index.ts';
import {
  type ExternalIssue,
  ProviderError,
  type RelationReach,
  type RelationSupport,
  type RelationsPatch,
} from '../providers/types.ts';
import { InvalidInputError } from '../services/errors.ts';
import { rememberRefused } from './carried.ts';
import type { SyncEnv } from './context.ts';

/** What the provider supports for this repository, less what it has refused here. */
export function relationSupportFor(env: SyncEnv): RelationSupport {
  const support = env.provider.relationSupport(env.connection);
  const refused = env.integration.unsupportedFields;
  return {
    parent: refused.includes('parent') ? null : support.parent,
    blockedBy: refused.includes('blockedBy') ? null : support.blockedBy,
  };
}

/** The repository's owner: the first part of its path. */
const ownerOf = (repo: string) => repo.split('/')[0]?.toLowerCase() ?? '';

function inReach(env: SyncEnv, reach: RelationReach, repo: string, integrationId: string) {
  switch (reach) {
    case 'repository':
      return integrationId === env.integration.id;
    case 'owner':
      return ownerOf(repo) === ownerOf(env.integration.repo);
    case 'instance':
      return true;
    default: {
      const _exhaustive: never = reach;
      return _exhaustive;
    }
  }
}

type LinkedIssue = { issueId: IssueId; ref: IssueRef; repo: string; integrationId: string };

/**
 * The provider issues the project's issues are linked to on this provider instance: the same
 * provider and base URL as the integration, in any of the project's repositories.
 */
async function linkedOnInstance(
  env: SyncEnv,
  where: { issueIds: readonly IssueId[] } | { refs: readonly IssueRef[] },
): Promise<LinkedIssue[]> {
  if ('issueIds' in where ? where.issueIds.length === 0 : where.refs.length === 0) return [];
  const rows = await env.db
    .select({
      issueId: externalLinks.issueId,
      number: externalLinks.externalNumber,
      repo: integrations.repo,
      integrationId: integrations.id,
    })
    .from(externalLinks)
    .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
    .where(
      and(
        eq(externalLinks.kind, 'issue'),
        isNotNull(externalLinks.externalNumber),
        eq(integrations.projectId, env.projectId),
        eq(integrations.provider, env.integration.provider),
        eq(integrations.baseUrl, env.integration.baseUrl),
        'issueIds' in where ? inArray(externalLinks.issueId, [...where.issueIds]) : undefined,
      ),
    );
  const linked = rows.flatMap((row) =>
    row.issueId && row.number !== null
      ? [
          {
            issueId: row.issueId,
            ref: issueRef(row.repo, row.number),
            repo: row.repo,
            integrationId: row.integrationId,
          },
        ]
      : [],
  );
  if ('issueIds' in where) return linked;
  const wanted = new Set(where.refs);
  return linked.filter((link) => wanted.has(link.ref));
}

/** The reference for each issue that is linked within `reach`, preferring this repository. */
async function refsFor(
  env: SyncEnv,
  issueIds: readonly IssueId[],
  reach: RelationReach,
): Promise<Map<IssueId, IssueRef>> {
  const linked = await linkedOnInstance(env, { issueIds });
  const refs = new Map<IssueId, IssueRef>();
  const here = (link: LinkedIssue) => (link.integrationId === env.integration.id ? 0 : 1);
  for (const link of linked.sort((a, b) => here(a) - here(b))) {
    if (refs.has(link.issueId) || !inReach(env, reach, link.repo, link.integrationId)) continue;
    refs.set(link.issueId, link.ref);
  }
  return refs;
}

/**
 * Tail's side of the synced relations. A parent that isn't linked within reach yet is left out,
 * so it reads as unchanged until it is; a blocker that isn't is not counted. Blockers in other
 * projects are Tail-only. A relation the provider doesn't support is left out.
 */
export async function localRelations(
  env: SyncEnv,
  issueId: IssueId,
  support: RelationSupport,
): Promise<Partial<SyncedRelations>> {
  const relations: Partial<SyncedRelations> = {};
  if (support.parent) {
    const [row] = await env.db
      .select({ parentId: issues.parentId })
      .from(issues)
      .where(eq(issues.id, issueId));
    const parentId = row?.parentId ?? null;
    if (parentId === null) relations.parent = null;
    else {
      const ref = (await refsFor(env, [parentId], support.parent)).get(parentId);
      if (ref) relations.parent = ref;
    }
  }
  if (support.blockedBy) {
    const blockers = await env.db
      .select({ id: issueRelations.fromIssueId })
      .from(issueRelations)
      .innerJoin(issues, eq(issues.id, issueRelations.fromIssueId))
      .where(
        and(
          eq(issueRelations.toIssueId, issueId),
          eq(issueRelations.kind, 'blocks'),
          eq(issues.projectId, env.projectId),
        ),
      );
    const refs = await refsFor(
      env,
      blockers.map((b) => b.id),
      support.blockedBy,
    );
    relations.blockedBy = [...refs.values()];
  }
  return relations;
}

/**
 * The provider's side, with references to issues Tail hasn't linked in this project dropped: a
 * parent Tail can't see reads as none, and such blockers aren't counted. Pushes change blockers
 * one by one, so the ones dropped here stay on the provider.
 */
export async function remoteRelations(
  env: SyncEnv,
  remote: ExternalIssue,
  support: RelationSupport,
): Promise<Partial<SyncedRelations>> {
  const read = remote.relations ?? {};
  const refs = [...(read.parent ? [read.parent] : []), ...(read.blockedBy ?? [])];
  const known = new Set((await linkedOnInstance(env, { refs })).map((link) => link.ref));
  const relations: Partial<SyncedRelations> = {};
  if (support.parent && read.parent !== undefined) {
    relations.parent = read.parent && known.has(read.parent) ? read.parent : null;
  }
  if (support.blockedBy && read.blockedBy !== undefined) {
    relations.blockedBy = read.blockedBy.filter((ref) => known.has(ref));
  }
  return relations;
}

/** What the provider needs to change to match the merge, or null when nothing. */
export function relationsPatch(
  remote: ExternalIssue,
  current: Partial<SyncedRelations>,
  merged: RelationMergeResult,
): RelationsPatch | null {
  const patch: RelationsPatch = {};
  const to = merged.toRemote;
  if (to.parent !== undefined) {
    patch.parent = { from: remote.relations?.parent ?? null, to: to.parent };
  }
  if (to.blockedBy !== undefined) {
    patch.blockedBy = refChanges(current.blockedBy ?? [], to.blockedBy);
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Applies the provider's relation changes to Tail, as the sync actor. */
export async function applyLocalRelations(
  env: SyncEnv,
  issueId: IssueId,
  local: Partial<SyncedRelations>,
  toLocal: Partial<SyncedRelations>,
): Promise<void> {
  const refs = [...(toLocal.parent ? [toLocal.parent] : []), ...(toLocal.blockedBy ?? [])];
  const byRef = new Map(
    (await linkedOnInstance(env, { refs: [...refs, ...(local.blockedBy ?? [])] })).map((l) => [
      l.ref,
      l.issueId,
    ]),
  );
  if (toLocal.parent !== undefined) {
    const parentId = toLocal.parent ? (byRef.get(toLocal.parent) ?? null) : null;
    try {
      await env.services.relations.setParent(env.actor, issueId, { parentId });
    } catch (error) {
      if (!(error instanceof InvalidInputError)) throw error;
    }
  }
  if (toLocal.blockedBy !== undefined) {
    const { add, remove } = refChanges(local.blockedBy ?? [], toLocal.blockedBy);
    for (const ref of add) {
      const other = byRef.get(ref);
      if (other) {
        await env.services.relations.add(env.actor, issueId, {
          side: 'blocked_by',
          issueId: other,
        });
      }
    }
    for (const ref of remove) {
      const other = byRef.get(ref);
      if (other) {
        await env.services.relations.remove(env.actor, issueId, {
          side: 'blocked_by',
          issueId: other,
        });
      }
    }
  }
}

/** The issue this one was closed as a duplicate of, when it is linked on this instance. */
export async function duplicateRef(env: SyncEnv, issueId: IssueId): Promise<IssueRef | undefined> {
  const [row] = await env.db
    .select({ id: issueRelations.toIssueId })
    .from(issueRelations)
    .where(and(eq(issueRelations.fromIssueId, issueId), eq(issueRelations.kind, 'duplicates')));
  if (!row) return undefined;
  return (await refsFor(env, [row.id], 'instance')).get(row.id);
}

/** Whether two reads agree on every relation both of them read. */
export function sameRelations(a: ExternalIssue, b: ExternalIssue): boolean {
  const x = a.relations ?? {};
  const y = b.relations ?? {};
  return (['parent', 'blockedBy'] as const).every(
    (key) =>
      x[key] === undefined ||
      y[key] === undefined ||
      JSON.stringify(x[key]) === JSON.stringify(y[key]),
  );
}

/**
 * Writes the merged relations to the provider. When the provider refuses one, the base keeps the
 * old value, so Tail's relation stays and is never undone. A repository that takes no relations
 * of that kind, such as a GitLab tier without blocking links, is remembered in the integration's
 * unsupported fields, and sync stops sending them; any other refusal shows on the integration and
 * is tried again on the next sync.
 */
export async function writeRelations(
  env: SyncEnv,
  remote: ExternalIssue,
  current: Partial<SyncedRelations>,
  merged: RelationMergeResult,
  base: SyncedRelations,
): Promise<SyncedRelations> {
  const patch = relationsPatch(remote, current, merged);
  if (!patch) return merged.nextBase;
  try {
    await env.provider.updateRelations({
      connection: env.connection,
      externalId: remote.externalId,
      patch,
    });
    return merged.nextBase;
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (error.kind === 'unsupported') {
      await rememberRefused(env, [
        ...(patch.parent ? (['parent'] as const) : []),
        ...(patch.blockedBy ? (['blockedBy'] as const) : []),
      ]);
    } else if (error.kind === 'forbidden') {
      await env.db
        .update(integrations)
        .set({ lastError: error.message })
        .where(eq(integrations.id, env.integration.id));
    } else {
      throw error;
    }
    return {
      parent: patch.parent ? base.parent : merged.nextBase.parent,
      blockedBy: patch.blockedBy ? base.blockedBy : merged.nextBase.blockedBy,
    };
  }
}
