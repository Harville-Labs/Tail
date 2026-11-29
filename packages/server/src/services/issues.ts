import {
  type Actor,
  allows,
  applyTemplate,
  closeReasonOf,
  ExternalAuthor,
  type IssueId,
  IssuePriority,
  IssueType,
  isClosedCategory,
  LabelId,
  type ProjectAccess,
  type ProjectId,
  type PullRequestState,
  parseIssueKey,
  type StatusId,
  type StatusRef,
  syncStateOf,
  TemplateId,
  UserId,
} from '@tail/domain';
import { and, count, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import { intakeKeys, issueLabels, issues, memberships, projects } from '../db/schema/index.ts';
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
import { ListIssuesInput, listConditions } from './issue-filters.ts';
import { milestoneChange, planningFields, resolveMilestone } from './issue-planning.ts';
import { sourceFor } from './issue-source.ts';
import { type IssueView, loadIssueViews } from './issue-view.ts';
import { labelsInProject } from './labels.ts';
import { announceChange } from './live.ts';
import type { MilestoneRef } from './milestones.ts';
import { addSyncTargets, chooseRepositories, RepositoryRefs } from './repositories.ts';
import { findStatus, loadStatuses, loadWorkflow, StatusInput, statusRef } from './statuses.ts';
import {
  assertCanLink,
  isSynced,
  linkIssue,
  type NewExternalLink,
  pushIssuesRelatedTo,
} from './sync-links.ts';
import { templateDefaults } from './templates.ts';

const Title = z.string().trim().min(1).max(256);
const Body = z.string().max(65536);

export const CreateIssueInput = z.object({
  title: Title,
  body: Body.optional(),
  type: IssueType.optional(),
  /** A status id or name. */
  status: StatusInput.optional(),
  priority: IssuePriority.optional(),
  assigneeId: UserId.nullable().optional(),
  labelIds: z.array(LabelId).max(50).optional(),
  ...planningFields,
  reporterEmail: z.email().max(254).optional(),
  externalAuthor: ExternalAuthor.optional(),
  /** Integration ids or `owner/name` paths; omitted means the repositories selected by default. */
  repositories: RepositoryRefs.optional(),
  /** Fills the fields left out from this template, and records it on the issue. */
  templateId: TemplateId.optional(),
});

export const UpdateIssueInput = z.object({
  version: z.number().int().positive(),
  title: Title.optional(),
  body: Body.optional(),
  type: IssueType.optional(),
  /** A status id or name. */
  status: StatusInput.optional(),
  priority: IssuePriority.optional(),
  assigneeId: UserId.nullable().optional(),
  labelIds: z.array(LabelId).max(50).optional(),
  ...planningFields,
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

export { ListIssuesInput, listConditions };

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
      const given = parseInput(CreateIssueInput, input);
      const triages =
        given.status ??
        given.priority ??
        given.assigneeId ??
        given.labelIds ??
        given.milestone ??
        given.dueDate ??
        given.estimate;
      if (triages !== undefined && !allows(access, 'issue.triage')) {
        throw new ForbiddenError(
          'You may not set status, priority, assignee, labels, milestone, due date, or estimate.',
        );
      }
      if (given.reporterEmail !== undefined && actor.kind !== 'intake') {
        throw new InvalidInputError('reporterEmail is only accepted from the intake endpoint.');
      }
      if (given.externalAuthor !== undefined && actor.kind !== 'sync') {
        throw new InvalidInputError('externalAuthor is only accepted from sync.');
      }
      const data =
        given.templateId === undefined
          ? given
          : applyTemplate(await templateDefaults(db, projectId, given.templateId), given);
      const body = data.body ?? '';

      let labelIds = data.labelIds ?? [];
      if (actor.kind === 'intake') {
        const [key] = await db
          .select({ defaultLabelIds: intakeKeys.defaultLabelIds })
          .from(intakeKeys)
          .where(eq(intakeKeys.id, actor.intakeKeyId));
        labelIds = key?.defaultLabelIds ?? [];
      }
      const workflow = await loadWorkflow(db, projectId);
      const status =
        actor.kind === 'intake' || data.status === undefined
          ? workflow.defaults.triage
          : findStatus(workflow.statuses, data.status);
      const assigneeId = data.assigneeId ?? null;
      await assertAssignable(db, projectId, assigneeId);
      const milestone = await resolveMilestone(db, projectId, data.milestone);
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
            body,
            statusId: status.id,
            priority: data.priority ?? 'none',
            type: data.type ?? (actor.kind === 'intake' ? 'feedback' : 'task'),
            assigneeId,
            milestoneId: milestone?.id ?? null,
            dueDate: data.dueDate ?? null,
            estimate: data.estimate ?? null,
            reporterId: actor.kind === 'user' ? actor.userId : null,
            reporterEmail: data.reporterEmail ?? null,
            externalAuthor: data.externalAuthor ?? null,
            source,
            templateId: data.templateId ?? null,
            closedAt: isClosedCategory(status.category) ? new Date() : null,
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
        await claimAttachments(tx, actor, projectId, { issueId: row.id }, body);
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
      const conditions = listConditions(db, projectId, f, await loadStatuses(db, projectId));
      const byDue = f.sort === 'due';
      if (f.cursor && !byDue) conditions.push(lt(issues.number, f.cursor));
      const offset = byDue ? (f.cursor ?? 0) : 0;
      const views = await loadIssueViews(db, {
        where: and(...conditions),
        limit: f.limit + 1,
        offset,
        showReporterEmail: showEmail(access),
        ...(byDue && { orderBy: [sql`${issues.dueDate} asc nulls last`, desc(issues.number)] }),
      });
      const page = views.slice(0, f.limit);
      const last = page.at(-1);
      const more = views.length > f.limit && last;
      return {
        issues: page,
        nextCursor: more ? (byDue ? offset + f.limit : last.number) : null,
      };
    },

    /**
     * How many issues match the filters in each of the project's statuses, by status id; `limit`
     * and `cursor` are ignored.
     */
    async countByStatus(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ListIssuesInput> = {},
    ): Promise<Record<StatusId, number>> {
      await authorize(db, actor, projectId, 'issue.read');
      const f = parseInput(ListIssuesInput, input);
      const statuses = await loadStatuses(db, projectId);
      const rows = await db
        .select({ statusId: issues.statusId, count: count() })
        .from(issues)
        .where(and(...listConditions(db, projectId, f, statuses)))
        .groupBy(issues.statusId);
      const counts = Object.fromEntries(statuses.map((s) => [s.id, 0])) as Record<StatusId, number>;
      for (const row of rows) counts[row.statusId] = row.count;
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
      const { version, title, body, labelIds, milestone: milestoneRef, ...triage } = data;
      if (
        (labelIds !== undefined ||
          milestoneRef !== undefined ||
          Object.values(triage).some((v) => v !== undefined)) &&
        !allows(access, 'issue.triage')
      ) {
        throw new ForbiddenError('You may not triage issues in this project.');
      }
      if (triage.assigneeId !== undefined) await assertAssignable(db, projectId, triage.assigneeId);

      const status =
        triage.status === undefined
          ? current.status
          : findStatus(await loadStatuses(db, projectId), triage.status);
      const milestone = await resolveMilestone(db, projectId, milestoneRef);
      const changes = diff(current, { title, body, ...triage, status, milestone });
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
        const closed = isClosedCategory(status.category);
        const closedAt =
          closed === isClosedCategory(current.status.category)
            ? current.closedAt
            : closed
              ? new Date()
              : null;
        const updated = await tx
          .update(issues)
          .set({
            ...(title !== undefined && { title }),
            ...(body !== undefined && { body }),
            ...triage,
            ...(milestone !== undefined && { milestoneId: milestone?.id ?? null }),
            statusId: status.id,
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
          SYNCED_CHANGES.some((field) => changes[field] !== undefined) ||
          labelsChanged ||
          syncStateOf(status) !== syncStateOf(current.status) ||
          closeReasonOf(status) !== closeReasonOf(current.status);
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
        await pushIssuesRelatedTo(tx, jobs, issueId);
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

/** Changes to these fields are pushed to linked provider issues. */
const SYNCED_CHANGES = ['title', 'body', 'milestone', 'dueDate', 'estimate'] as const;

function diff(
  current: IssueView,
  next: {
    title?: string | undefined;
    body?: string | undefined;
    type?: IssueView['type'] | undefined;
    status: StatusRef;
    priority?: IssueView['priority'] | undefined;
    assigneeId?: UserId | null | undefined;
    milestone?: MilestoneRef | null | undefined;
    dueDate?: string | null | undefined;
    estimate?: number | null | undefined;
  },
): Record<string, Change> {
  const changes: Record<string, Change> = {};
  if (next.title !== undefined && next.title !== current.title) {
    changes.title = { from: current.title, to: next.title };
  }
  if (next.body !== undefined && next.body !== current.body) {
    changes.body = { edited: true };
  }
  if (next.status.id !== current.status.id) {
    changes.status = { from: statusRef(current.status), to: statusRef(next.status) };
  }
  if (next.milestone !== undefined && next.milestone?.id !== current.milestone?.id) {
    changes.milestone = {
      from: milestoneChange(current.milestone),
      to: milestoneChange(next.milestone),
    };
  }
  for (const field of ['type', 'priority', 'dueDate', 'estimate'] as const) {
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
