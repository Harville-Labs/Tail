import { type Actor, type ProjectId, ProjectRole, type UserId } from '@tail/domain';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '../db/client.ts';
import { memberships, user } from '../db/schema/index.ts';
import { authorize, type ServiceContext } from './context.ts';
import { ConflictError, isUniqueViolation, NotFoundError, parseInput } from './errors.ts';

export const AddMemberInput = z.object({
  email: z.email().trim().toLowerCase(),
  role: ProjectRole,
});

export type MemberView = {
  userId: UserId;
  name: string;
  email: string;
  role: ProjectRole;
};

async function assertOwnerRemains(
  tx: Transaction,
  projectId: ProjectId,
  leaving: UserId,
): Promise<void> {
  const owners = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.projectId, projectId), eq(memberships.role, 'owner')))
    .for('update');
  if (owners.every((owner) => owner.userId === leaving)) {
    throw new ConflictError('A project needs at least one owner. Make someone else owner first.');
  }
}

export function membershipService(ctx: ServiceContext) {
  const { db } = ctx;

  async function find(tx: Transaction, projectId: ProjectId, userId: UserId) {
    const [row] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.projectId, projectId), eq(memberships.userId, userId)))
      .for('update');
    if (!row) throw new NotFoundError('That user is not a member of this project.');
    return row;
  }

  return {
    async list(actor: Actor, projectId: ProjectId): Promise<MemberView[]> {
      await authorize(db, actor, projectId, 'issue.read');
      return db
        .select({
          userId: memberships.userId,
          name: user.name,
          email: user.email,
          role: memberships.role,
        })
        .from(memberships)
        .innerJoin(user, eq(user.id, memberships.userId))
        .where(eq(memberships.projectId, projectId))
        .orderBy(asc(user.name));
    },

    async add(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof AddMemberInput>,
    ): Promise<MemberView> {
      await authorize(db, actor, projectId, 'member.manage');
      const data = parseInput(AddMemberInput, input);
      const [found] = await db.select().from(user).where(eq(user.email, data.email));
      if (!found) {
        throw new NotFoundError(
          `No one has signed up with ${data.email}. Ask them to create an account first.`,
        );
      }
      try {
        await db.insert(memberships).values({ projectId, userId: found.id, role: data.role });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(`${data.email} is already a member of this project.`, {
            cause: error,
          });
        }
        throw error;
      }
      return { userId: found.id, name: found.name, email: found.email, role: data.role };
    },

    async changeRole(
      actor: Actor,
      projectId: ProjectId,
      userId: UserId,
      role: ProjectRole,
    ): Promise<void> {
      await authorize(db, actor, projectId, 'member.manage');
      const next = parseInput(ProjectRole, role);
      await db.transaction(async (tx) => {
        const current = await find(tx, projectId, userId);
        if (current.role === 'owner' && next !== 'owner') {
          await assertOwnerRemains(tx, projectId, userId);
        }
        await tx.update(memberships).set({ role: next }).where(eq(memberships.id, current.id));
      });
    },

    async remove(actor: Actor, projectId: ProjectId, userId: UserId): Promise<void> {
      await authorize(db, actor, projectId, 'member.manage');
      await db.transaction(async (tx) => {
        const current = await find(tx, projectId, userId);
        if (current.role === 'owner') await assertOwnerRemains(tx, projectId, userId);
        await tx.delete(memberships).where(eq(memberships.id, current.id));
      });
    },
  };
}

export type MembershipService = ReturnType<typeof membershipService>;
