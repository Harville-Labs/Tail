import {
  type MilestoneFields,
  MilestoneFields as MilestoneFieldsSchema,
  type MilestoneId,
  type MilestoneSide,
  mergeMilestone,
} from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import { milestoneLinks, milestones } from '../db/schema/index.ts';
import type { ExternalMilestone } from '../providers/types.ts';
import type { MilestoneRow } from '../services/index.ts';
import { recordSyncAudit } from '../services/sync-audit.ts';
import type { SyncEnv } from './context.ts';

type MilestoneLinkRow = typeof milestoneLinks.$inferSelect;

const fieldsOf = (row: Pick<MilestoneRow, keyof MilestoneFields>): MilestoneFields => ({
  title: row.title,
  description: row.description,
  dueDate: row.dueDate,
  state: row.state,
});

const isEmpty = (patch: object) => Object.keys(patch).length === 0;

async function localMilestone(env: SyncEnv, id: MilestoneId): Promise<MilestoneRow | null> {
  const [row] = await env.db.select().from(milestones).where(eq(milestones.id, id));
  return row ?? null;
}

async function linkWhere(
  env: SyncEnv,
  where: { milestoneId: MilestoneId } | { externalId: string },
): Promise<MilestoneLinkRow | null> {
  const [row] = await env.db
    .select()
    .from(milestoneLinks)
    .where(
      and(
        eq(milestoneLinks.integrationId, env.integration.id),
        'milestoneId' in where
          ? eq(milestoneLinks.milestoneId, where.milestoneId)
          : eq(milestoneLinks.externalId, where.externalId),
      ),
    );
  return row ?? null;
}

const listRemote = (env: SyncEnv) => env.provider.listMilestones({ connection: env.connection });

/**
 * Merges a linked milestone against its base and writes each side what it is missing. A copy
 * older than the one the base was taken from holds no change and is skipped.
 */
async function reconcileMilestone(
  env: SyncEnv,
  link: MilestoneLinkRow,
  remote: ExternalMilestone,
): Promise<void> {
  if (remote.updatedAt < link.externalUpdatedAt) return;
  const local = await localMilestone(env, link.milestoneId);
  if (!local) return;
  const localSide: MilestoneSide = { fields: fieldsOf(local), updatedAt: local.updatedAt };
  const result = mergeMilestone(MilestoneFieldsSchema.parse(link.baseSnapshot), localSide, {
    fields: remote.fields,
    updatedAt: remote.updatedAt,
  });
  let latest = remote;
  if (!isEmpty(result.toRemote)) {
    latest = await env.provider.updateMilestone({
      connection: env.connection,
      externalId: remote.externalId,
      patch: result.toRemote,
    });
  }
  if (!isEmpty(result.toLocal)) {
    await env.services.milestones.update(env.actor, local.id, result.toLocal);
  }
  await env.db
    .update(milestoneLinks)
    .set({
      baseSnapshot: result.nextBase,
      externalUrl: latest.url,
      externalUpdatedAt: latest.updatedAt,
    })
    .where(eq(milestoneLinks.id, link.id));
}

/**
 * Links a Tail milestone to its copy in this repository, then merges them. The base is the
 * provider's copy, so where the two differ Tail's values are pushed.
 */
async function link(
  env: SyncEnv,
  milestoneId: MilestoneId,
  remote: ExternalMilestone,
): Promise<void> {
  const [row] = await env.db
    .insert(milestoneLinks)
    .values({
      integrationId: env.integration.id,
      milestoneId,
      externalId: remote.externalId,
      externalUrl: remote.url,
      baseSnapshot: remote.fields,
      externalUpdatedAt: remote.updatedAt,
    })
    .onConflictDoNothing()
    .returning();
  if (row) await reconcileMilestone(env, row, remote);
}

/**
 * The provider's id for the Tail milestone with this title, for an issue that uses it. Uses the
 * linked copy, links the provider's milestone with the same title, or creates one.
 */
export async function remoteMilestoneFor(env: SyncEnv, title: string): Promise<string> {
  const local = await env.services.milestones.ensure(env.actor, env.projectId, { title });
  const linked = await linkWhere(env, { milestoneId: local.id });
  if (linked) {
    if (MilestoneFieldsSchema.parse(linked.baseSnapshot).title === local.title) {
      return linked.externalId;
    }
    const remote = (await listRemote(env)).find((m) => m.externalId === linked.externalId);
    if (remote) {
      await reconcileMilestone(env, linked, remote);
      return linked.externalId;
    }
    await env.db.delete(milestoneLinks).where(eq(milestoneLinks.id, linked.id));
  }
  const remote =
    (await listRemote(env)).find((m) => m.fields.title === title) ??
    (await env.provider.createMilestone({ connection: env.connection, fields: fieldsOf(local) }));
  await link(env, local.id, remote);
  return remote.externalId;
}

/**
 * The Tail milestone for a provider milestone an issue uses: its linked milestone, kept in step,
 * or the Tail milestone with its title, created from the provider's when there is none.
 */
export async function localMilestoneFor(
  env: SyncEnv,
  externalId: string | null,
  title: string,
): Promise<MilestoneId> {
  const remote = externalId
    ? (await listRemote(env)).find((m) => m.externalId === externalId)
    : undefined;
  const linked = externalId ? await linkWhere(env, { externalId }) : null;
  if (linked && remote) {
    await reconcileMilestone(env, linked, remote);
    return linked.milestoneId;
  }
  const local = await env.services.milestones.ensure(
    env.actor,
    env.projectId,
    remote ? { ...remote.fields, title } : { title },
  );
  if (remote && !(await linkWhere(env, { milestoneId: local.id }))) {
    await link(env, local.id, remote);
  }
  return local.id;
}

/**
 * A milestone deleted on the provider: its link goes first, so deleting the Tail milestone queues
 * the deletion of its copies in the project's other repositories but not in this one.
 */
async function removeGone(env: SyncEnv, row: MilestoneLinkRow): Promise<void> {
  await env.db.delete(milestoneLinks).where(eq(milestoneLinks.id, row.id));
  const local = await localMilestone(env, row.milestoneId);
  if (!local) return;
  await env.services.milestones.remove(env.actor, local.id);
  await recordSyncAudit(env.db, {
    projectId: env.projectId,
    integrationId: env.integration.id,
    kind: 'milestone.deleted',
    subject: local.title,
    externalUrl: row.externalUrl,
  });
}

/**
 * Merges every linked milestone of this integration with the provider's copy, from one complete
 * listing; one the provider no longer has was deleted there, so it is deleted in Tail. With
 * `only`, just that one.
 */
export async function syncMilestoneLinks(env: SyncEnv, only?: MilestoneId): Promise<void> {
  const links = await env.db
    .select()
    .from(milestoneLinks)
    .where(
      and(
        eq(milestoneLinks.integrationId, env.integration.id),
        only ? eq(milestoneLinks.milestoneId, only) : undefined,
      ),
    );
  if (links.length === 0) return;
  const remotes = new Map((await listRemote(env)).map((m) => [m.externalId, m]));
  for (const row of links) {
    const remote = remotes.get(row.externalId);
    if (remote) await reconcileMilestone(env, row, remote);
    else await removeGone(env, row);
  }
}
