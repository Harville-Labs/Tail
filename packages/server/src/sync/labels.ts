import { type LabelFields, LabelFields as LabelFieldsSchema, mergeLabel } from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import { labelLinks, labels } from '../db/schema/index.ts';
import { type ExternalLabel, ProviderError } from '../providers/types.ts';
import { ConflictError, ServiceError } from '../services/errors.ts';
import { recordSyncAudit } from '../services/sync-audit.ts';
import type { SyncEnv } from './context.ts';

type LabelLinkRow = typeof labelLinks.$inferSelect;
type LabelRow = { id: LabelLinkRow['labelId']; name: string; color: string; description: string };

const fieldsOf = (row: LabelRow): LabelFields => ({
  name: row.name,
  color: row.color,
  description: row.description,
});

const isEmpty = (patch: object) => Object.keys(patch).length === 0;
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The changes that make `from` equal `to`. */
function difference(from: LabelFields, to: LabelFields): Partial<LabelFields> {
  return Object.fromEntries(
    (Object.keys(to) as (keyof LabelFields)[])
      .filter((field) => from[field] !== to[field])
      .map((field) => [field, to[field]]),
  );
}

async function saveBase(
  env: SyncEnv,
  linkId: LabelLinkRow['id'],
  base: LabelFields,
  remote: ExternalLabel,
) {
  await env.db
    .update(labelLinks)
    .set({ baseSnapshot: base, readOnly: remote.readOnly === true })
    .where(eq(labelLinks.id, linkId));
}

/**
 * Writes Tail's side of a merge. A name another Tail label already has is left for a person to
 * sort out; the base keeps the old name, so the rename is tried again next time.
 */
async function applyLocal(
  env: SyncEnv,
  local: LabelRow,
  patch: Partial<LabelFields>,
  base: LabelFields,
): Promise<LabelFields> {
  try {
    await env.services.labels.update(env.actor, env.projectId, local.id, patch);
    return base;
  } catch (error) {
    if (!(error instanceof ConflictError) || patch.name === undefined) throw error;
    const { name: _name, ...rest } = patch;
    if (!isEmpty(rest)) await env.services.labels.update(env.actor, env.projectId, local.id, rest);
    return { ...base, name: local.name };
  }
}

/**
 * Writes the provider's side of a merge and says whether it did. Renaming onto a name the
 * repository already uses links that label instead and merges with it, which saves its own base.
 */
async function applyRemote(
  env: SyncEnv,
  link: LabelLinkRow,
  local: LabelRow,
  remote: ExternalLabel,
  patch: Partial<LabelFields>,
  remotes: ExternalLabel[],
): Promise<boolean> {
  try {
    await env.provider.updateLabel({
      connection: env.connection,
      externalId: remote.externalId,
      name: remote.fields.name,
      patch,
    });
    return true;
  } catch (error) {
    if (!(error instanceof ProviderError && error.kind === 'invalid') || patch.name === undefined) {
      throw error;
    }
    const taken = remotes.find(
      (other) => other.externalId !== remote.externalId && sameName(other.fields.name, local.name),
    );
    if (!taken || (await linkOf(env, { externalId: taken.externalId }))) throw error;
    const [moved] = await env.db
      .update(labelLinks)
      .set({ externalId: taken.externalId, baseSnapshot: taken.fields })
      .where(eq(labelLinks.id, link.id))
      .returning();
    if (moved) await reconcile(env, moved, local, taken, remotes);
    return false;
  }
}

/** Merges a linked label against its base and writes each side what it is missing. */
async function reconcile(
  env: SyncEnv,
  link: LabelLinkRow,
  local: LabelRow,
  remote: ExternalLabel,
  remotes: ExternalLabel[],
): Promise<void> {
  if (remote.readOnly) {
    const patch = difference(fieldsOf(local), remote.fields);
    const base = isEmpty(patch)
      ? remote.fields
      : await applyLocal(env, local, patch, remote.fields);
    await saveBase(env, link.id, base, remote);
    return;
  }
  const result = mergeLabel(
    LabelFieldsSchema.parse(link.baseSnapshot),
    fieldsOf(local),
    remote.fields,
  );
  let base = result.nextBase;
  if (!isEmpty(result.toLocal)) base = await applyLocal(env, local, result.toLocal, base);
  if (
    !isEmpty(result.toRemote) &&
    !(await applyRemote(env, link, local, remote, result.toRemote, remotes))
  ) {
    return;
  }
  await saveBase(env, link.id, base, remote);
}

async function linkOf(env: SyncEnv, where: { externalId: string }) {
  const [row] = await env.db
    .select()
    .from(labelLinks)
    .where(
      and(
        eq(labelLinks.integrationId, env.integration.id),
        eq(labelLinks.externalId, where.externalId),
      ),
    );
  return row ?? null;
}

/**
 * Links a pair, then merges it. The base is Tail's copy, so where two labels found by name differ
 * the provider's values are taken: a repository's labels are not recolored by the grey labels Tail
 * makes for names it imports.
 */
async function link(
  env: SyncEnv,
  local: LabelRow,
  remote: ExternalLabel,
  remotes: ExternalLabel[],
) {
  const [row] = await env.db
    .insert(labelLinks)
    .values({
      integrationId: env.integration.id,
      labelId: local.id,
      externalId: remote.externalId,
      baseSnapshot: fieldsOf(local),
      readOnly: remote.readOnly === true,
    })
    .onConflictDoNothing()
    .returning();
  if (row) await reconcile(env, row, local, remote, remotes);
}

/**
 * A label deleted on the provider: its link goes first, so deleting the Tail label queues the
 * deletion of its copies in the project's other repositories but not in this one.
 */
async function removeGone(env: SyncEnv, row: LabelLinkRow, local: LabelRow | undefined) {
  await env.db.delete(labelLinks).where(eq(labelLinks.id, row.id));
  if (!local) return;
  await env.services.labels.remove(env.actor, env.projectId, local.id);
  await recordSyncAudit(env.db, {
    projectId: env.projectId,
    integrationId: env.integration.id,
    kind: 'label.deleted',
    subject: local.name,
    externalUrl: null,
  });
}

/**
 * Makes the project's labels and the repository's labels the same, from one complete listing:
 * linked pairs merge, a linked label missing from the repository is deleted in Tail, and every
 * other label on either side is linked by name or created on the side that lacks it. A listing
 * that fails throws before anything changes.
 */
export async function syncLabels(env: SyncEnv): Promise<void> {
  env.memo.labelsSynced = true;
  const remotes = await env.provider.listLabels({ connection: env.connection });
  const locals = await env.db
    .select({
      id: labels.id,
      name: labels.name,
      color: labels.color,
      description: labels.description,
    })
    .from(labels)
    .where(eq(labels.projectId, env.projectId));
  const links = await env.db
    .select()
    .from(labelLinks)
    .where(eq(labelLinks.integrationId, env.integration.id));
  const localById = new Map(locals.map((row) => [row.id, row]));
  const remoteById = new Map(remotes.map((remote) => [remote.externalId, remote]));
  const linkedLocal = new Set(links.map((row) => row.labelId));

  for (const row of links) {
    const remote = remoteById.get(row.externalId);
    const local = localById.get(row.labelId);
    if (!remote) await removeGone(env, row, local);
    else if (local) await reconcile(env, row, local, remote, remotes);
  }
  for (const remote of remotes) {
    if (await linkOf(env, { externalId: remote.externalId })) continue;
    const unlinked = locals.filter((row) => !linkedLocal.has(row.id));
    const local =
      unlinked.find((row) => row.name === remote.fields.name) ??
      unlinked.find((row) => sameName(row.name, remote.fields.name)) ??
      (await createLocal(env, remote));
    if (!local) continue;
    linkedLocal.add(local.id);
    await link(env, local, remote, remotes);
  }
  for (const local of locals) {
    if (linkedLocal.has(local.id)) continue;
    const remote = await createRemote(env, local);
    if (remote) await link(env, local, remote, [...remotes, remote]);
  }
}

/**
 * A provider label Tail can't hold, such as a name over Tail's limit or one taken by a label
 * linked elsewhere, stays unlinked instead of stopping the run.
 */
async function createLocal(env: SyncEnv, remote: ExternalLabel): Promise<LabelRow | null> {
  try {
    return await env.services.labels.create(env.actor, env.projectId, remote.fields);
  } catch (error) {
    if (error instanceof ServiceError) return null;
    throw error;
  }
}

/** Likewise a Tail label whose name the repository already gives a label linked elsewhere. */
async function createRemote(env: SyncEnv, local: LabelRow): Promise<ExternalLabel | null> {
  try {
    return await env.provider.createLabel({ connection: env.connection, fields: fieldsOf(local) });
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'invalid') return null;
    throw error;
  }
}

/**
 * Runs `syncLabels` once per sync run, before an issue merge whose labels changed on either
 * side, so a renamed label reaches the issue as a rename rather than as a second label.
 */
export async function syncLabelsOnce(env: SyncEnv): Promise<boolean> {
  if (env.memo.labelsSynced) return false;
  await syncLabels(env);
  return true;
}
