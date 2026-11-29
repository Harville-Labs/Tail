import { type Actor, IssueId, MyIssueView, type UserId } from '@tail/domain';
import { and, asc, desc, eq, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  comments,
  issueSubscriptions,
  issues,
  labels,
  memberships,
  notifications,
} from '../db/schema/index.ts';
import { requireUser, type ServiceContext } from './context.ts';
import { InvalidInputError, parseInput } from './errors.ts';
import { type IssueView, loadIssueViews } from './issue-view.ts';
import { ListIssuesInput, listConditions } from './issues.ts';

export const MyIssuesInput = ListIssuesInput.omit({
  status: true,
  assigneeId: true,
  cursor: true,
}).extend({
  view: MyIssueView.default('assigned'),
  cursor: z.string().max(80).optional(),
});

export type MyIssuePage = { issues: IssueView[]; nextCursor: string | null };

const CURSOR = /^(\d{1,20})_([0-9a-f-]{36})$/;

/** A page cursor: the last issue's update time in microseconds, and its id. */
function parseCursor(text: string): { micros: string; id: IssueId } {
  const match = CURSOR.exec(text);
  const id = IssueId.safeParse(match?.[2]);
  if (!match?.[1] || !id.success) {
    throw new InvalidInputError('cursor must be the nextCursor of an earlier page.');
  }
  return { micros: match[1], id: id.data };
}

function watching(userId: UserId): SQL {
  return sql`exists (select 1 from ${issueSubscriptions} where ${issueSubscriptions.issueId} = ${issues.id} and ${issueSubscriptions.userId} = ${userId} and ${issueSubscriptions.subscribed})`;
}

function notified(userId: UserId, reason?: 'mentioned'): SQL {
  const why = reason ? sql` and ${notifications.reason} = ${reason}` : sql``;
  return sql`exists (select 1 from ${notifications} where ${notifications.issueId} = ${issues.id} and ${notifications.userId} = ${userId}${why})`;
}

function commented(userId: UserId): SQL {
  return sql`exists (select 1 from ${comments} where ${comments.issueId} = ${issues.id} and ${comments.authorId} = ${userId})`;
}

/** Which issues each view shows. Subscribed is watched or mentioned; recent is any of these. */
function viewCondition(view: MyIssueView, userId: UserId): SQL | undefined {
  const assigned = eq(issues.assigneeId, userId);
  const reported = eq(issues.reporterId, userId);
  switch (view) {
    case 'assigned':
      return assigned;
    case 'reported':
      return reported;
    case 'subscribed':
      return sql`(${watching(userId)} or ${notified(userId, 'mentioned')})`;
    case 'recent':
      return sql`(${assigned} or ${reported} or ${watching(userId)} or ${commented(userId)} or ${notified(userId)})`;
  }
}

/** Issues that concern the signed-in user, across every project they are a member of. */
export function myIssueService(ctx: ServiceContext) {
  const { db } = ctx;

  return {
    async list(actor: Actor, input: z.input<typeof MyIssuesInput> = {}): Promise<MyIssuePage> {
      const me = requireUser(actor, 'list their issues');
      const f = parseInput(MyIssuesInput, input);
      const member = sql`${issues.projectId} in (select ${memberships.projectId} from ${memberships} where ${memberships.userId} = ${me.userId})`;
      const after = f.cursor ? parseCursor(f.cursor) : null;
      const views = await loadIssueViews(db, {
        where: and(
          member,
          viewCondition(f.view, me.userId),
          ...listConditions(db, null, f),
          after
            ? sql`(${issues.updatedAt}, ${issues.id}) < (timestamptz 'epoch' + ${after.micros}::bigint * interval '1 microsecond', ${after.id}::uuid)`
            : undefined,
        ),
        limit: f.limit + 1,
        showReporterEmail: false,
        orderBy: [desc(issues.updatedAt), desc(issues.id)],
      });
      const page = views.slice(0, f.limit);
      const last = page.at(-1);
      if (views.length <= f.limit || !last) return { issues: page, nextCursor: null };
      const [row] = await db
        .select({
          micros: sql<string>`(extract(epoch from ${issues.updatedAt}) * 1000000)::bigint`,
        })
        .from(issues)
        .where(eq(issues.id, last.id));
      return { issues: page, nextCursor: row ? `${row.micros}_${last.id}` : null };
    },

    /** Label names in the user's projects, for filtering My issues. */
    async labelNames(actor: Actor): Promise<string[]> {
      const me = requireUser(actor, 'list their labels');
      const rows = await db
        .selectDistinct({ name: labels.name })
        .from(labels)
        .innerJoin(memberships, eq(memberships.projectId, labels.projectId))
        .where(eq(memberships.userId, me.userId))
        .orderBy(asc(labels.name));
      return rows.map((row) => row.name);
    },
  };
}

export type MyIssueService = ReturnType<typeof myIssueService>;
