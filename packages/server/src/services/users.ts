import { type Actor, InstanceRole, type UserId } from '@tail/domain';
import { asc, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { user } from '../db/schema/index.ts';
import { requireUser, requireWriteScope, type ServiceContext } from './context.ts';
import { ConflictError, ForbiddenError, NotFoundError, parseInput } from './errors.ts';

/**
 * Makes the earliest user an instance admin when no admin exists yet. Ids are UUIDv7, so the
 * lowest id is the first sign-up; concurrent sign-ups all pick the same row, so this is safe to
 * run after every sign-up.
 */
export async function promoteFirstUser(db: Database): Promise<void> {
  await db.execute(sql`
    update "user" set instance_role = 'admin'
    where id = (select id from "user" order by id limit 1)
      and not exists (select 1 from "user" where instance_role = 'admin')
  `);
}

export type UserView = {
  id: UserId;
  name: string;
  email: string;
  instanceRole: InstanceRole;
  createdAt: Date;
};

const columns = {
  id: user.id,
  name: user.name,
  email: user.email,
  instanceRole: user.instanceRole,
  createdAt: user.createdAt,
};

function requireAdmin(actor: Actor, what: string) {
  const admin = requireUser(actor, what);
  if (admin.instanceRole !== 'admin') {
    throw new ForbiddenError(`Only an instance admin may ${what}.`);
  }
  return admin;
}

export function userService(ctx: ServiceContext) {
  const { db } = ctx;

  return {
    async list(actor: Actor): Promise<UserView[]> {
      requireAdmin(actor, 'list users');
      return db.select(columns).from(user).orderBy(asc(user.name), asc(user.id));
    },

    async setInstanceRole(actor: Actor, userId: UserId, role: InstanceRole): Promise<UserView> {
      const admin = requireAdmin(actor, 'change instance roles');
      requireWriteScope(admin, 'change instance roles');
      const next = parseInput(InstanceRole, role);
      return db.transaction(async (tx) => {
        const admins = await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.instanceRole, 'admin'))
          .for('update');
        if (next === 'user' && admins.every((a) => a.id === userId)) {
          throw new ConflictError('Tail needs at least one admin. Make someone else admin first.');
        }
        const [row] = await tx
          .update(user)
          .set({ instanceRole: next })
          .where(eq(user.id, userId))
          .returning(columns);
        if (!row) throw new NotFoundError('User not found.');
        return row;
      });
    },
  };
}

export type UserService = ReturnType<typeof userService>;
