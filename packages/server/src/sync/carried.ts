import {
  OPTIONAL_SYNCED_FIELDS,
  type OptionalSyncedField,
  type RemoteFields,
  type SyncedFields,
} from '@tail/domain';
import { eq } from 'drizzle-orm';
import { integrations } from '../db/schema/index.ts';
import type { SyncEnv } from './context.ts';

/**
 * The provider's fields without the ones this integration found it doesn't take, so the merge
 * treats them as not carried even when a read returns them.
 */
export function carriedFields(env: SyncEnv, fields: RemoteFields): RemoteFields {
  const unsupported = env.integration.unsupportedFields;
  if (unsupported.length === 0) return fields;
  const carried = { ...fields };
  for (const field of unsupported) delete carried[field];
  return carried;
}

/** The fields to create a provider issue with, empty where this integration takes none. */
export function creatableFields(env: SyncEnv, fields: SyncedFields): SyncedFields {
  const created = { ...fields };
  for (const field of env.integration.unsupportedFields) created[field] = null;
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
  const next: OptionalSyncedField[] = [...env.integration.unsupportedFields, ...missing];
  env.integration.unsupportedFields = next;
  await env.db
    .update(integrations)
    .set({ unsupportedFields: next })
    .where(eq(integrations.id, env.integration.id));
}
