import type { Actor, ActorRef, IssueEventId, IssueEventKind, IssueId } from '@tail/domain';
import { asc, eq } from 'drizzle-orm';
import { issueEvents } from '../db/schema/index.ts';
import { authorize, issueProjectId, type ServiceContext } from './context.ts';

export type IssueEventView = {
  id: IssueEventId;
  issueId: IssueId;
  actor: ActorRef;
  kind: IssueEventKind;
  payload: Record<string, unknown>;
  createdAt: Date;
};

export function eventService(ctx: ServiceContext) {
  const { db } = ctx;
  return {
    async list(actor: Actor, issueId: IssueId): Promise<IssueEventView[]> {
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      return db
        .select()
        .from(issueEvents)
        .where(eq(issueEvents.issueId, issueId))
        .orderBy(asc(issueEvents.createdAt), asc(issueEvents.id));
    },
  };
}

export type EventService = ReturnType<typeof eventService>;
