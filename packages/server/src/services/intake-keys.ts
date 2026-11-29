import {
  type Actor,
  type IntakeActor,
  type IntakeKeyId,
  LabelId,
  type ProjectId,
} from '@tail/domain';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { randomToken } from '../crypto.ts';
import { intakeKeys, projects } from '../db/schema/index.ts';
import { authorize, type ServiceContext } from './context.ts';
import { NotFoundError, parseInput } from './errors.ts';
import { labelsInProject } from './labels.ts';

export const INTAKE_KEY_PREFIX = 'tail_pk_';

const Origin = z
  .url()
  .transform((value) => new URL(value))
  .refine((url) => url.protocol === 'https:' || url.hostname === 'localhost', {
    message: 'must be an https:// origin (http:// is allowed only for localhost)',
  })
  .transform((url) => url.origin);

export const CreateIntakeKeyInput = z.object({
  name: z.string().trim().min(1).max(100),
  allowedOrigins: z.array(Origin).max(20).default([]),
  defaultLabelIds: z.array(LabelId).max(20).default([]),
});

export type IntakeKeyView = {
  id: IntakeKeyId;
  projectId: ProjectId;
  name: string;
  publicKey: string;
  allowedOrigins: string[];
  defaultLabelIds: LabelId[];
  revokedAt: Date | null;
  createdAt: Date;
};

export type ResolvedIntakeKey = { actor: IntakeActor; allowedOrigins: string[] };

export function intakeKeyService(ctx: ServiceContext) {
  const { db } = ctx;

  return {
    async create(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof CreateIntakeKeyInput>,
    ): Promise<IntakeKeyView> {
      await authorize(db, actor, projectId, 'intake.manage');
      const data = parseInput(CreateIntakeKeyInput, input);
      await labelsInProject(db, projectId, data.defaultLabelIds);
      const [row] = await db
        .insert(intakeKeys)
        .values({
          projectId,
          name: data.name,
          publicKey: randomToken(INTAKE_KEY_PREFIX, 18),
          allowedOrigins: [...new Set(data.allowedOrigins)],
          defaultLabelIds: [...new Set(data.defaultLabelIds)],
        })
        .returning();
      if (!row) throw new Error('Inserting the intake key returned no row.');
      return row;
    },

    async list(actor: Actor, projectId: ProjectId): Promise<IntakeKeyView[]> {
      await authorize(db, actor, projectId, 'intake.manage');
      return db
        .select()
        .from(intakeKeys)
        .where(eq(intakeKeys.projectId, projectId))
        .orderBy(desc(intakeKeys.createdAt));
    },

    async revoke(actor: Actor, projectId: ProjectId, keyId: IntakeKeyId): Promise<void> {
      await authorize(db, actor, projectId, 'intake.manage');
      const revoked = await db
        .update(intakeKeys)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(intakeKeys.id, keyId),
            eq(intakeKeys.projectId, projectId),
            isNull(intakeKeys.revokedAt),
          ),
        )
        .returning({ id: intakeKeys.id });
      if (revoked.length === 0) throw new NotFoundError('Intake key not found or already revoked.');
    },

    /** Resolves a public intake key for the intake endpoint, or null when it is unknown or revoked. */
    async resolve(publicKey: string): Promise<ResolvedIntakeKey | null> {
      if (!publicKey.startsWith(INTAKE_KEY_PREFIX)) return null;
      const [row] = await db
        .select({
          id: intakeKeys.id,
          projectId: intakeKeys.projectId,
          allowedOrigins: intakeKeys.allowedOrigins,
        })
        .from(intakeKeys)
        .innerJoin(projects, eq(projects.id, intakeKeys.projectId))
        .where(
          and(
            eq(intakeKeys.publicKey, publicKey),
            isNull(intakeKeys.revokedAt),
            isNull(projects.archivedAt),
          ),
        );
      if (!row) return null;
      return {
        actor: { kind: 'intake', intakeKeyId: row.id, projectId: row.projectId },
        allowedOrigins: row.allowedOrigins,
      };
    },

    /** Whether any active key allows this origin. CORS preflights carry no key, so they ask this. */
    async allowsOrigin(origin: string): Promise<boolean> {
      const [row] = await db
        .select({ id: intakeKeys.id })
        .from(intakeKeys)
        .innerJoin(projects, eq(projects.id, intakeKeys.projectId))
        .where(
          and(
            sql`${origin} = any(${intakeKeys.allowedOrigins})`,
            isNull(intakeKeys.revokedAt),
            isNull(projects.archivedAt),
          ),
        )
        .limit(1);
      return row !== undefined;
    },
  };
}

export type IntakeKeyService = ReturnType<typeof intakeKeyService>;
