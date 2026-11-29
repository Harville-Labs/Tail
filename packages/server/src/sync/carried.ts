import {
  OPTIONAL_SYNCED_FIELDS,
  type OptionalSyncedField,
  type RemoteFields,
  type SyncedFields,
  type UnsupportedField,
} from '@tail/domain';
import { eq } from 'drizzle-orm';
import { integrations } from '../db/schema/index.ts';
import type { SyncEnv } from './context.ts';

/** The optional fields this integration found its provider doesn't take. */
function optionalFields(env: SyncEnv): OptionalSyncedField[] {
  return OPTIONAL_SYNCED_FIELDS.filter((field) =>
    env.integration.unsupportedFields.includes(field),
  );
}

/**
 * The provider's fields without the ones this integration found it doesn't take, so the merge
 * treats them as not carried even when a read returns them.
 */
export function carriedFields(env: SyncEnv, fields: RemoteFields): RemoteFields {
  const unsupported = optionalFields(env);
  if (unsupported.length === 0) return fields;
  const carried = { ...fields };
  for (const field of unsupported) delete carried[field];
  return carried;
}

/** The fields to create a provider issue with, empty where this integration takes none. */
export function creatableFields(env: SyncEnv, fields: SyncedFields): SyncedFields {
  const created = { ...fields };
  for (const field of optionalFields(env)) created[field] = null;
  return created;
}

/**
 * Remembers the optional fields Tail sent that the provider's answer left out: it ignored or
 * refused them, like GitLab Free with weight. Sync stops sending them to this integration.
 */
export async function rememberUnsupported(
  env: SyncEnv,
  sent: Partial<SyncedFields>,
  answer: RemoteFields,
): Promise<void> {
  const missing = OPTIONAL_SYNCED_FIELDS.filter(
    (field) =>
      sent[field] !== undefined &&
      sent[field] !== null &&
      answer[field] === undefined &&
      !env.integration.unsupportedFields.includes(field),
  );
  if (missing.length === 0) return;
  await rememberRefused(env, missing);
}

/** Records fields or relations the provider refused, so sync stops sending them here. */
export async function rememberRefused(
  env: SyncEnv,
  refused: readonly UnsupportedField[],
): Promise<void> {
  const fresh = refused.filter((field) => !env.integration.unsupportedFields.includes(field));
  if (fresh.length === 0) return;
  const next = [...env.integration.unsupportedFields, ...fresh];
  env.integration.unsupportedFields = next;
  env.connection.unsupported = next;
  await env.db
    .update(integrations)
    .set({ unsupportedFields: next })
    .where(eq(integrations.id, env.integration.id));
}
