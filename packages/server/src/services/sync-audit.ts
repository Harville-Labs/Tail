import type { Actor, IntegrationId, ProjectId, SyncAuditKind } from '@tail/domain';
import { desc, eq } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { integrations, syncAudit } from '../db/schema/index.ts';
import { authorize, type ServiceContext } from './context.ts';
import { NotFoundError } from './errors.ts';

export type SyncAuditEntry = {
  projectId: ProjectId;
  integrationId: IntegrationId;
  kind: SyncAuditKind;
  /** What it was, such as `TAIL-12 Fix crash` or a label's name, since the thing itself is gone. */
  subject: string;
  externalUrl: string | null;
};

export type SyncAuditView = typeof syncAudit.$inferSelect;

/** Records something sync deleted or refused, for the integration's "Deleted by sync" list. */
export async function recordSyncAudit(db: Executor, entry: SyncAuditEntry): Promise<void> {
  await db.insert(syncAudit).values(entry);
}

const SHOWN = 50;

export function syncAuditService(ctx: ServiceContext) {
  const { db } = ctx;
  return {
    /** The integration's latest audit entries, newest first. */
    async list(actor: Actor, integrationId: IntegrationId): Promise<SyncAuditView[]> {
      const [row] = await db
        .select({ projectId: integrations.projectId })
        .from(integrations)
        .where(eq(integrations.id, integrationId));
      if (!row) throw new NotFoundError('Integration not found.');
      await authorize(db, actor, row.projectId, 'integration.manage');
      return db
        .select()
        .from(syncAudit)
        .where(eq(syncAudit.integrationId, integrationId))
        .orderBy(desc(syncAudit.createdAt), desc(syncAudit.id))
        .limit(SHOWN);
    },
  };
}

export type SyncAuditService = ReturnType<typeof syncAuditService>;
