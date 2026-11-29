import {
  type Actor,
  allows,
  type BulkActionId,
  closeReasonOf,
  type IssueId,
  IssuePriority,
  IssueType,
  isClosedCategory,
  LabelId,
  type ProjectAccess,
  type ProjectId,
  type PullRequestState,
  syncStateOf,
  UserId,
} from '@tail/domain';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Transaction } from '../db/client.ts';
import { issueLabels, issues, memberships } from '../db/schema/index.ts';
import { recordActivity } from './activity.ts';
import { claimAttachments } from './attachments.ts';
import { authorize, instanceToday, issueProjectId, type ServiceContext } from './context.ts';
import { resolveCycle } from './cycles.ts';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  parseInput,
} from './errors.ts';
import { diff, SYNCED_CHANGES } from './issue-diff.ts';
import { planningFields, resolveMilestone } from './issue-planning.ts';
import { type IssueView, loadIssueViews } from './issue-view.ts';
import { labelsInProject } from './labels.ts';
import { findStatus, loadStatuses, StatusInput } from './statuses.ts';
import { isSynced } from './sync-links.ts';

const Title = z.string().trim().min(1).max(256);
const Body = z.string().max(65536);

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

export const showEmail = (access: ProjectAccess) => allows(access, 'issue.triage');

export async function assertAssignable(
  db: Executor,
  projectId: ProjectId,
  userId: UserId | null,
): Promise<void> {
  if (userId === null) return;
  const [row] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.projectId, projectId), eq(memberships.userId, userId)));
  if (!row) throw new InvalidInputError('The assignee must be a member of this project.');
}

export async function viewById(
  executor: Executor,
  issueId: IssueId,
  access: ProjectAccess,
): Promise<IssueView> {
  const [view] = await loadIssueViews(executor, {
    where: eq(issues.id, issueId),
    showReporterEmail: showEmail(access),
  });
  if (!view) throw new NotFoundError('Issue not found.');
  return view;
}

/**
 * Updates one issue inside `tx`: the permission checks, the version check, the write, its
 * activity, and the sync push. Single edits and each issue of a bulk action both come through
 * here. Returns the actor's access to the issue's project.
 */
export async function updateIssue(
  tx: Transaction,
  ctx: Pick<ServiceContext, 'jobs' | 'now'>,
  actor: Actor,
  issueId: IssueId,
  input: z.input<typeof UpdateIssueInput>,
  options: { reason?: UpdateReason | undefined; bulkActionId?: BulkActionId | undefined } = {},
): Promise<ProjectAccess> {
  if (options.reason && actor.kind !== 'sync') {
    throw new ForbiddenError('Only sync may give a pull request as the reason for an update.');
  }
  const projectId = await issueProjectId(tx, issueId);
  const { access } = await authorize(tx, actor, projectId, 'issue.read');
  const data = parseInput(UpdateIssueInput, input);
  const current = await viewById(tx, issueId, access);

  const ownIssue = actor.kind === 'user' && current.reporter?.id === actor.userId;
  const editsText = data.title !== undefined || data.body !== undefined;
  if (
    editsText &&
    !allows(access, 'issue.edit') &&
    !(ownIssue && allows(access, 'issue.edit_own'))
  ) {
    throw new ForbiddenError('You may only edit the title and body of issues you reported.');
  }
  const {
    version,
    title,
    body,
    labelIds,
    milestone: milestoneRef,
    cycle: cycleRef,
    ...triage
  } = data;
  if (cycleRef !== undefined && !allows(access, 'issue.edit')) {
    throw new ForbiddenError('You may not move issues between cycles.');
  }
  if (
    (labelIds !== undefined ||
      milestoneRef !== undefined ||
      Object.values(triage).some((v) => v !== undefined)) &&
    !allows(access, 'issue.triage')
  ) {
    throw new ForbiddenError('You may not triage issues in this project.');
  }
  if (triage.assigneeId !== undefined) await assertAssignable(tx, projectId, triage.assigneeId);

  const status =
    triage.status === undefined
      ? current.status
      : findStatus(await loadStatuses(tx, projectId), triage.status);
  const milestone = await resolveMilestone(tx, projectId, milestoneRef);
  const cycle =
    cycleRef === undefined || cycleRef === current.cycle?.id || cycleRef === current.cycle?.number
      ? undefined
      : await resolveCycle(tx, projectId, cycleRef, instanceToday(ctx));
  const changes = diff(current, { title, body, ...triage, status, milestone, cycle });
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
    return access;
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
      ...(cycle !== undefined && { cycleId: cycle?.id ?? null }),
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
    bulkActionId: options.bulkActionId,
  });
  const syncedChanged =
    SYNCED_CHANGES.some((field) => changes[field] !== undefined) ||
    labelsChanged ||
    syncStateOf(status) !== syncStateOf(current.status) ||
    closeReasonOf(status) !== closeReasonOf(current.status);
  if (syncedChanged && (await isSynced(tx, issueId))) {
    await ctx.jobs.enqueue('sync.push-issue', { issueId }, { tx });
  }
  return access;
}

function staleVersion(): ConflictError {
  return new ConflictError('This issue changed since you loaded it. Reload it and try again.');
}
