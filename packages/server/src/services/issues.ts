import {
  type Actor,
  allows,
  ExternalAuthor,
  ISSUE_STATUSES,
  type IssueId,
  IssuePriority,
  IssueStatus,
  IssueType,
  isClosed,
  LabelId,
  type ProjectAccess,
  type ProjectId,
  type PullRequestState,
  parseIssueKey,
  SyncState,
  toSyncState,
  UserId,
} from '@tail/domain';
import {
  and,
  count,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import {
  intakeKeys,
  issueLabels,
  issues,
  labels,
  memberships,
  projects,
} from '../db/schema/index.ts';
import { recordActivity } from './activity.ts';
import { claimAttachments } from './attachments.ts';
import { authorize, issueProjectId, type ServiceContext } from './context.ts';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  parseInput,
} from './errors.ts';
import { sourceFor } from './issue-source.ts';
import { type IssueView, loadIssueViews } from './issue-view.ts';
import { labelsInProject } from './labels.ts';
import { announceChange } from './live.ts';
import { addSyncTargets, chooseRepositories, RepositoryRefs } from './repositories.ts';
import { assertCanLink, isSynced, linkIssue, type NewExternalLink } from './sync-links.ts';

const Title = z.string().trim().min(1).max(256);
const Body = z.string().max(65536);

export const CreateIssueInput = z.object({
  title: Title,
  body: Body.default(''),
  type: IssueType.optional(),
  status: IssueStatus.optional(),
  priority: IssuePriority.optional(),
  assigneeId: UserId.nullable().optional(),
  labelIds: z.array(LabelId).max(50).optional(),
  reporterEmail: z.email().max(254).optional(),
  externalAuthor: ExternalAuthor.optional(),
  /** Integration ids or `owner/name` paths; omitted means the repositories selected by default. */
  repositories: RepositoryRefs.optional(),
});

export const UpdateIssueInput = z.object({
  version: z.number().int().positive(),
  title: Title.optional(),
  body: Body.optional(),
  type: IssueType.optional(),
  status: IssueStatus.optional(),
  priority: IssuePriority.optional(),
  assigneeId: UserId.nullable().optional(),
  labelIds: z.array(LabelId).max(50).optional(),
});

export const ListIssuesInput = z.object({
  status: z.array(IssueStatus).optional(),
  state: SyncState.optional(),
  priority: z.array(IssuePriority).optional(),
  type: z.array(IssueType).optional(),
  assigneeId: UserId.nullable().optional(),
  label: z.string().trim().min(1).optional(),
  labels: z.array(z.string().trim().min(1)).max(10).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.number().int().positive().optional(),
});

/** Why sync changed an issue, recorded on its `issue.updated` event. */
export type UpdateReason = {
  pullRequest: { number: number; url: string; state: PullRequestState };
};

export type IssuePage = { issues: IssueView[]; nextCursor: number | null };

const showEmail = (access: ProjectAccess) => allows(access, 'issue.triage');

async function assertAssignable(db: Executor, projectId: ProjectId, userId: UserId | null) {
  if (userId === null) return;
  const [row] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.projectId, projectId), eq(memberships.userId, userId)));
  if (!row) throw new InvalidInputError('The assignee must be a member of this project.');
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export type ListFilters = z.output<typeof ListIssuesInput>;

/** The filters as conditions, within one project or, with null, across projects. */
export function listConditions(
  db: Executor,
  projectId: ProjectId | null,
  f: Omit<Partial<ListFilters>, 'cursor'>,
): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [projectId ? eq(issues.projectId, projectId) : undefined];
  if (f.status) conditions.push(inArray(issues.status, f.status));
  if (f.state === 'closed') conditions.push(isNotNull(issues.closedAt));
  if (f.state === 'open') conditions.push(isNull(issues.closedAt));
  if (f.priority) conditions.push(inArray(issues.priority, f.priority));
  if (f.type) conditions.push(inArray(issues.type, f.type));
  if (f.assigneeId === null) conditions.push(isNull(issues.assigneeId));
  if (f.assigneeId) conditions.push(eq(issues.assigneeId, f.assigneeId));
  if (f.q) {
    const pattern = `%${escapeLike(f.q)}%`;
    conditions.push(or(ilike(issues.title, pattern), ilike(issues.body, pattern)));
  }
  for (const name of new Set([...(f.label ? [f.label] : []), ...(f.labels ?? [])])) {
    const labelled = db
      .select({ issueId: issueLabels.issueId })
      .from(issueLabels)
      .innerJoin(labels, eq(labels.id, issueLabels.labelId))
      .where(and(projectId ? eq(labels.projectId, projectId) : undefined, eq(labels.name, name)));
    conditions.push(inArray(issues.id, labelled));
  }
  return conditions;
}

export function issueService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

  async function viewById(executor: Executor, issueId: IssueId, access: ProjectAccess) {
    const [view] = await loadIssueViews(executor, {
      where: eq(issues.id, issueId),
      showReporterEmail: showEmail(access),
    });
    if (!view) throw new NotFoundError('Issue not found.');
    return view;
  }

  return {
    async create(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof CreateIssueInput>,
      options: { link?: NewExternalLink } = {},
    ): Promise<IssueView> {
      const { project, access } = await authorize(db, actor, projectId, 'issue.create');
      assertCanLink(actor, options.link);
      if (project.archivedAt) throw new ConflictError('This project is archived.');
      const data = parseInput(CreateIssueInput, input);
      const triages = data.status ?? data.priority ?? data.assigneeId ?? data.labelIds;
      if (triages !== undefined && !allows(access, 'issue.triage')) {
        throw new ForbiddenError('You may not set status, priority, assignee, or labels.');
      }
      if (data.reporterEmail !== undefined && actor.kind !== 'intake') {
        throw new InvalidInputError('reporterEmail is only accepted from the intake endpoint.');
      }
      if (data.externalAuthor !== undefined && actor.kind !== 'sync') {
        throw new InvalidInputError('externalAuthor is only accepted from sync.');
      }

      let labelIds = data.labelIds ?? [];
      if (actor.kind === 'intake') {
        const [key] = await db
          .select({ defaultLabelIds: intakeKeys.defaultLabelIds })
          .from(intakeKeys)
          .where(eq(intakeKeys.id, actor.intakeKeyId));
        labelIds = key?.defaultLabelIds ?? [];
      }
      const status = actor.kind === 'intake' ? 'triage' : (data.status ?? 'triage');
      const assigneeId = data.assigneeId ?? null;
      await assertAssignable(db, projectId, assigneeId);
      const source = await sourceFor(db, actor);
      const targets =
        actor.kind === 'sync' ? [] : await chooseRepositories(db, projectId, data.repositories);

      const created = await db.transaction(async (tx) => {
        const chosen = await labelsInProject(tx, projectId, labelIds);
        const [counter] = await tx
          .update(projects)
          .set({ nextIssueNumber: sql`${projects.nextIssueNumber} + 1` })
          .where(eq(projects.id, projectId))
          .returning({ number: sql<number>`${projects.nextIssueNumber} - 1` });
        if (!counter) throw new NotFoundError('Project not found.');
        const [row] = await tx
          .insert(issues)
          .values({
            projectId,
            number: counter.number,
            title: data.title,
            body: data.body,
            status,
            priority: data.priority ?? 'none',
            type: data.type ?? (actor.kind === 'intake' ? 'feedback' : 'task'),
            assigneeId,
            reporterId: actor.kind === 'user' ? actor.userId : null,
            reporterEmail: data.reporterEmail ?? null,
            externalAuthor: data.externalAuthor ?? null,
            source,
            closedAt: isClosed(status) ? new Date() : null,
          })
          .returning({ id: issues.id });
        if (!row) throw new Error('Inserting the issue returned no row.');
        if (chosen.length > 0) {
          await tx
            .insert(issueLabels)
            .values(chosen.map((l) => ({ issueId: row.id, labelId: l.id })));
        }
        await recordActivity(tx, ctx, {
          projectId,
          issueId: row.id,
          actor,
          kind: 'issue.created',
          payload: { source },
        });
        await claimAttachments(tx, actor, projectId, { issueId: row.id }, data.body);
        if (options.link) await linkIssue(tx, jobs, row.id, options.link);
        await addSyncTargets(tx, jobs, row.id, targets);
        return row.id;
      });
      return viewById(db, created, access);
    },

    async list(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ListIssuesInput> = {},
    ): Promise<IssuePage> {
      const { access } = await authorize(db, actor, projectId, 'issue.read');
      const f = parseInput(ListIssuesInput, input);
      const conditions = listConditions(db, projectId, f);
      if (f.cursor) conditions.push(lt(issues.number, f.cursor));
      const views = await loadIssueViews(db, {
        where: and(...conditions),
        limit: f.limit + 1,
        showReporterEmail: showEmail(access),
      });
      const page = views.slice(0, f.limit);
      const last = page.at(-1);
      return { issues: page, nextCursor: views.length > f.limit && last ? last.number : null };
    },

    /** How many issues match the filters in each status; `limit` and `cursor` are ignored. */
    async countByStatus(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ListIssuesInput> = {},
    ): Promise<Record<IssueStatus, number>> {
      await authorize(db, actor, projectId, 'issue.read');
      const f = parseInput(ListIssuesInput, input);
      const rows = await db
        .select({ status: issues.status, count: count() })
        .from(issues)
        .where(and(...listConditions(db, projectId, f)))
        .groupBy(issues.status);
      const counts = Object.fromEntries(ISSUE_STATUSES.map((s) => [s, 0])) as Record<
        IssueStatus,
        number
      >;
      for (const row of rows) counts[row.status] = row.count;
      return counts;
    },

    async get(actor: Actor, issueId: IssueId): Promise<IssueView> {
      const { access } = await authorize(
        db,
        actor,
        await issueProjectId(db, issueId),
        'issue.read',
      );
      return viewById(db, issueId, access);
    },

    async getByKey(actor: Actor, key: string): Promise<IssueView> {
      const parsed = parseIssueKey(key.toUpperCase());
      if (!parsed) throw new NotFoundError('Issue not found.');
      const [row] = await db
        .select({ id: issues.id, projectId: issues.projectId })
        .from(issues)
        .innerJoin(projects, eq(projects.id, issues.projectId))
        .where(and(eq(projects.key, parsed.projectKey), eq(issues.number, parsed.number)));
      if (!row) throw new NotFoundError('Issue not found.');
      const { access } = await authorize(db, actor, row.projectId, 'issue.read');
      return viewById(db, row.id, access);
    },

    async update(
      actor: Actor,
      issueId: IssueId,
      input: z.input<typeof UpdateIssueInput>,
      options: { reason?: UpdateReason } = {},
    ): Promise<IssueView> {
      if (options.reason && actor.kind !== 'sync') {
        throw new ForbiddenError('Only sync may give a pull request as the reason for an update.');
      }
      const projectId = await issueProjectId(db, issueId);
      const { access } = await authorize(db, actor, projectId, 'issue.read');
      const data = parseInput(UpdateIssueInput, input);
      const current = await viewById(db, issueId, access);

      const ownIssue = actor.kind === 'user' && current.reporter?.id === actor.userId;
      const editsText = data.title !== undefined || data.body !== undefined;
      if (
        editsText &&
        !allows(access, 'issue.edit') &&
        !(ownIssue && allows(access, 'issue.edit_own'))
      ) {
        throw new ForbiddenError('You may only edit the title and body of issues you reported.');
      }
      const { version, title, body, labelIds, ...triage } = data;
      if (
        (labelIds !== undefined || Object.values(triage).some((v) => v !== undefined)) &&
        !allows(access, 'issue.triage')
      ) {
        throw new ForbiddenError('You may not triage issues in this project.');
      }
      if (triage.assigneeId !== undefined) await assertAssignable(db, projectId, triage.assigneeId);

      const changes = diff(current, { title, body, ...triage });
      const status = triage.status ?? current.status;
      await db.transaction(async (tx) => {
        let labelsChanged = false;
        if (labelIds !== undefined) {
          const next = await labelsInProject(tx, projectId, labelIds);
          const before = current.labels.map((l) => l.name);
          const after = next.map((l) => l.name).sort();
          labelsChanged = before.join('\n') !== after.join('\n');
          if (labelsChanged) {
            changes.labels = { from: before, to: after };
            await tx.delete(issueLabels).where(eq(issueLabels.issueId, issueId));
            if (next.length > 0) {
              await tx.insert(issueLabels).values(next.map((l) => ({ issueId, labelId: l.id })));
            }
          }
        }
        if (Object.keys(changes).length === 0) {
          if (version !== current.version) throw staleVersion();
          return;
        }
        const closedAt =
          isClosed(status) === isClosed(current.status)
            ? current.closedAt
            : isClosed(status)
              ? new Date()
              : null;
        const updated = await tx
          .update(issues)
          .set({
            ...(title !== undefined && { title }),
            ...(body !== undefined && { body }),
            ...triage,
            closedAt,
            version: sql`${issues.version} + 1`,
          })
          .where(and(eq(issues.id, issueId), eq(issues.version, version)))
          .returning({ id: issues.id });
        if (updated.length === 0) throw staleVersion();
        if (changes.body !== undefined && body !== undefined) {
          await claimAttachments(tx, actor, projectId, { issueId }, body);
        }
        await recordActivity(tx, ctx, {
          projectId,
          issueId,
          actor,
          kind: 'issue.updated',
          payload: { changes, ...(options.reason && { reason: options.reason }) },
        });
        const syncedChanged =
          changes.title !== undefined ||
          changes.body !== undefined ||
          labelsChanged ||
          toSyncState(status) !== toSyncState(current.status);
        if (syncedChanged && (await isSynced(tx, issueId))) {
          await jobs.enqueue('sync.push-issue', { issueId }, { tx });
        }
      });
      return viewById(db, issueId, access);
    },

    /** Records who opened an imported issue on the provider, for issues imported without one. */
    async attributeExternal(actor: Actor, issueId: IssueId, author: ExternalAuthor): Promise<void> {
      if (actor.kind !== 'sync') throw new ForbiddenError('Only sync may set an external author.');
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.edit');
      const data = parseInput(ExternalAuthor, author);
      await db.transaction(async (tx) => {
        const set = await tx
          .update(issues)
          .set({ externalAuthor: data, updatedAt: sql`${issues.updatedAt}` })
          .where(
            and(
              eq(issues.id, issueId),
              isNull(issues.externalAuthor),
              inArray(issues.source, ['github', 'gitlab']),
            ),
          )
          .returning({ id: issues.id });
        if (set.length > 0) await announceChange(tx, issueId);
      });
    },

    async remove(actor: Actor, issueId: IssueId): Promise<void> {
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.delete');
      await db.transaction(async (tx) => {
        await announceChange(tx, issueId);
        await tx.delete(issues).where(eq(issues.id, issueId));
        await jobs.enqueue('attachments.cleanup', {}, { tx });
      });
    },
  };
}

function staleVersion(): ConflictError {
  return new ConflictError('This issue changed since you loaded it. Reload it and try again.');
}

type Change = { from: unknown; to: unknown } | { edited: true };

function diff(
  current: IssueView,
  next: {
    title?: string | undefined;
    body?: string | undefined;
    type?: IssueView['type'] | undefined;
    status?: IssueView['status'] | undefined;
    priority?: IssueView['priority'] | undefined;
    assigneeId?: UserId | null | undefined;
  },
): Record<string, Change> {
  const changes: Record<string, Change> = {};
  if (next.title !== undefined && next.title !== current.title) {
    changes.title = { from: current.title, to: next.title };
  }
  if (next.body !== undefined && next.body !== current.body) {
    changes.body = { edited: true };
  }
  for (const field of ['type', 'status', 'priority'] as const) {
    const value = next[field];
    if (value !== undefined && value !== current[field]) {
      changes[field] = { from: current[field], to: value };
    }
  }
  const assignee = current.assignee?.id ?? null;
  if (next.assigneeId !== undefined && next.assigneeId !== assignee) {
    changes.assigneeId = { from: assignee, to: next.assigneeId };
  }
  return changes;
}

export type IssueService = ReturnType<typeof issueService>;
