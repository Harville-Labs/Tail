import {
  type BulkChanges,
  type BulkFields,
  cycleLabel,
  formatIssueKey,
  type IssueId,
  type LabelId,
  type ProjectId,
  type ResolvedChanges,
} from '@tail/domain';
import { and, eq, inArray } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { issueLabels, issues, labels, projects, user } from '../db/schema/index.ts';
import { resolveCycle } from './cycles.ts';
import { InvalidInputError } from './errors.ts';
import { assertAssignable } from './issue-update.ts';
import { findMilestone, loadMilestones } from './milestones.ts';
import { findStatus, loadStatuses } from './statuses.ts';

async function labelIds(
  db: Executor,
  projectId: ProjectId,
  refs: readonly string[] | undefined,
): Promise<{ ids: LabelId[]; names: string[] } | undefined> {
  if (!refs) return undefined;
  const rows = await db
    .select({ id: labels.id, name: labels.name })
    .from(labels)
    .where(eq(labels.projectId, projectId));
  const found = refs.map((ref) => {
    const lower = ref.toLowerCase();
    const label =
      rows.find((l) => l.id === ref) ?? rows.find((l) => l.name.toLowerCase() === lower);
    if (!label) throw new InvalidInputError(`No label "${ref}" in this project.`);
    return label;
  });
  return { ids: found.map((l) => l.id), names: found.map((l) => l.name) };
}

const labelPhrase = (verb: string, names: readonly string[]) =>
  `${verb} ${names.length === 1 ? 'label' : 'labels'} ${names.join(', ')}`;

/**
 * Resolves a bulk action's names against the project, once for every issue, and describes it in
 * phrases like "status to Done". An unknown status, label, milestone, or assignee fails the whole
 * action before anything changes.
 */
export async function resolveBulkChanges(
  db: Executor,
  projectId: ProjectId,
  changes: BulkChanges,
  today: string,
): Promise<{ resolved: ResolvedChanges; phrases: string[]; movedTo?: string }> {
  const resolved: ResolvedChanges = {};
  const phrases: string[] = [];
  let movedTo: string | undefined;
  if (changes.status !== undefined) {
    const status = findStatus(await loadStatuses(db, projectId), changes.status);
    resolved.statusId = status.id;
    phrases.push(`status to ${status.name}`);
    movedTo = status.name;
  }
  if (changes.priority !== undefined) {
    resolved.priority = changes.priority;
    phrases.push(`priority to ${changes.priority}`);
  }
  if (changes.type !== undefined) {
    resolved.type = changes.type;
    phrases.push(`type to ${changes.type}`);
  }
  if (changes.assigneeId !== undefined) {
    await assertAssignable(db, projectId, changes.assigneeId);
    resolved.assigneeId = changes.assigneeId;
    if (changes.assigneeId === null) phrases.push('unassigned');
    else {
      const [row] = await db
        .select({ name: user.name })
        .from(user)
        .where(eq(user.id, changes.assigneeId));
      phrases.push(`assignee to ${row?.name ?? 'a member'}`);
    }
  }
  const add = await labelIds(db, projectId, changes.addLabels);
  if (add) {
    resolved.addLabelIds = add.ids;
    phrases.push(labelPhrase('added', add.names));
  }
  const remove = await labelIds(db, projectId, changes.removeLabels);
  if (remove) {
    resolved.removeLabelIds = remove.ids;
    phrases.push(labelPhrase('removed', remove.names));
  }
  if (changes.milestone !== undefined) {
    if (changes.milestone === null) {
      resolved.milestoneId = null;
      phrases.push('removed milestone');
    } else {
      const milestone = findMilestone(await loadMilestones(db, projectId), changes.milestone);
      resolved.milestoneId = milestone.id;
      phrases.push(`milestone to ${milestone.title}`);
    }
  }
  if (changes.dueDate !== undefined) {
    resolved.dueDate = changes.dueDate;
    phrases.push(changes.dueDate === null ? 'removed due date' : `due date to ${changes.dueDate}`);
  }
  if (changes.estimate !== undefined) {
    resolved.estimate = changes.estimate;
    phrases.push(
      changes.estimate === null ? 'removed estimate' : `estimate to ${changes.estimate} points`,
    );
  }
  if (changes.parentId !== undefined) {
    resolved.parentId = changes.parentId;
    if (changes.parentId === null) phrases.push('removed parent');
    else {
      const [parent] = await db
        .select({ number: issues.number, projectKey: projects.key })
        .from(issues)
        .innerJoin(projects, eq(projects.id, issues.projectId))
        .where(eq(issues.id, changes.parentId));
      if (!parent) throw new InvalidInputError('The parent issue does not exist.');
      phrases.push(`parent to ${formatIssueKey(parent)}`);
    }
  }
  if (changes.cycle !== undefined) {
    const cycle = await resolveCycle(db, projectId, changes.cycle, today);
    resolved.cycleId = cycle?.id ?? null;
    phrases.push(cycle ? `cycle to ${cycleLabel(cycle)}` : 'removed from cycle');
  }
  return movedTo !== undefined && phrases.length === 1
    ? { resolved, phrases, movedTo }
    : { resolved, phrases };
}

export type LockedIssue = { fields: BulkFields; version: number; key: string };

/** One issue of the project, locked for the rest of the transaction, or null if it isn't there. */
export async function lockIssue(
  tx: Executor,
  projectId: ProjectId,
  issueId: IssueId,
): Promise<LockedIssue | null> {
  const [row] = await tx
    .select({
      statusId: issues.statusId,
      priority: issues.priority,
      type: issues.type,
      assigneeId: issues.assigneeId,
      milestoneId: issues.milestoneId,
      dueDate: issues.dueDate,
      estimate: issues.estimate,
      parentId: issues.parentId,
      cycleId: issues.cycleId,
      version: issues.version,
      number: issues.number,
      projectKey: projects.key,
    })
    .from(issues)
    .innerJoin(projects, eq(projects.id, issues.projectId))
    .where(and(eq(issues.id, issueId), eq(issues.projectId, projectId)))
    .for('update', { of: issues });
  if (!row) return null;
  const attached = await tx
    .select({ labelId: issueLabels.labelId })
    .from(issueLabels)
    .where(inArray(issueLabels.issueId, [issueId]));
  const { version, number, projectKey, ...fields } = row;
  return {
    fields: { ...fields, labelIds: attached.map((l) => l.labelId).sort() },
    version,
    key: formatIssueKey({ projectKey, number }),
  };
}
