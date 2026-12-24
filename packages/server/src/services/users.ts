import {
  type Actor,
  InstanceRole,
  PEOPLE_RESULT_LIMIT,
  PeopleQuery,
  type ProjectId,
  queryTerms,
  rankPeople,
  type UserId,
} from "@tail/domain";
import { and, asc, desc, eq, gt, notExists, type SQL, sql } from "drizzle-orm";
import type { Database, Executor } from "../db/client.ts";
import { memberships, projectInvites, session, user } from "../db/schema/index.ts";
import { type BucketPolicy, createRateLimiter } from "../rate-limit.ts";
import { authorize, requireAdmin, requireWriteScope, type ServiceContext } from "./context.ts";
import { ConflictError, NotFoundError, parseInput, RateLimitedError } from "./errors.ts";
import { escapeLike } from "./like.ts";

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

export async function userName(db: Executor, userId: UserId): Promise<string | null> {
  const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, userId));
  return row?.name ?? null;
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

/** Someone with an account who could join a project. `invited` when an invite to it is pending. */
export type CandidateView = {
  id: UserId;
  name: string;
  email: string;
  image: string | null;
  invited: boolean;
};

/** Enough for a picker that searches as you type, but not for walking the user table. */
const CANDIDATE_SEARCHES: BucketPolicy = { capacity: 60, refillPerSecond: 1 };
/** Rows read before ranking; the ranking then keeps the best twenty. */
const PREFILTER_ROWS = 200;

/** Every letter of `term` in order, anything between them: the loosest form a ranked match takes. */
const inOrder = (term: string) => `%${Array.from(term, escapeLike).join("%")}%`;

export function userService(ctx: ServiceContext) {
  const { db } = ctx;
  const now = () => ctx.now?.() ?? new Date();
  const limiter = createRateLimiter(db, () => now().getTime());

  return {
    /**
     * People with an account who aren't in the project yet, for the add-member picker: the best
     * fuzzy matches on name and email, or the most recently active with an empty search.
     */
    async searchCandidates(
      actor: Actor,
      projectId: ProjectId,
      query: string,
    ): Promise<CandidateView[]> {
      await authorize(db, actor, projectId, "member.manage");
      const text = parseInput(PeopleQuery, query);
      if (actor.kind === "user") {
        const wait = await limiter.take(`member-candidates:${actor.userId}`, CANDIDATE_SEARCHES);
        if (wait > 0) {
          throw new RateLimitedError(`Too many searches. Try again in ${wait} seconds.`, wait);
        }
      }
      const terms = queryTerms(text);
      const haystack = sql`lower(${user.name} || ' ' || ${user.email})`;
      const lastActive = sql<Date | null>`(select max(${session.updatedAt}) from ${session} where ${session.userId} = ${user.id})`;
      const whole = sql`${haystack} like ${`%${escapeLike(terms.join(" "))}%`}`;
      const order: SQL[] = terms.length > 0 ? [desc(whole)] : [];
      const rows = await db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
          invited: sql<boolean>`${projectInvites.id} is not null`,
        })
        .from(user)
        .leftJoin(
          projectInvites,
          and(
            eq(projectInvites.projectId, projectId),
            eq(projectInvites.email, user.email),
            gt(projectInvites.expiresAt, now()),
          ),
        )
        .where(and(
          notExists(
            db
              .select({ one: sql`1` })
              .from(memberships)
              .where(and(eq(memberships.projectId, projectId), eq(memberships.userId, user.id))),
          ),
          ...terms.map((term) => sql`${haystack} like ${inOrder(term)}`),
        ))
        .orderBy(...order, sql`${lastActive} desc nulls last`, desc(user.createdAt), asc(user.id))
        .limit(terms.length > 0 ? PREFILTER_ROWS : PEOPLE_RESULT_LIMIT);
      return rankPeople(text, rows);
    },

    async list(actor: Actor): Promise<UserView[]> {
      requireAdmin(actor, "list users");
      return db.select(columns).from(user).orderBy(asc(user.name), asc(user.id));
    },

    async setInstanceRole(actor: Actor, userId: UserId, role: InstanceRole): Promise<UserView> {
      const admin = requireAdmin(actor, "change instance roles");
      requireWriteScope(admin, "change instance roles");
      const next = parseInput(InstanceRole, role);
      return db.transaction(async (tx) => {
        const admins = await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.instanceRole, "admin"))
          .for("update");
        if (next === "user" && admins.every((a) => a.id === userId)) {
          throw new ConflictError("Tail needs at least one admin. Make someone else admin first.");
        }
        const [row] = await tx
          .update(user)
          .set({ instanceRole: next })
          .where(eq(user.id, userId))
          .returning(columns);
        if (!row) throw new NotFoundError("User not found.");
        return row;
      });
    },
  };
}
