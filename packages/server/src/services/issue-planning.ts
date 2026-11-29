import { CycleRefInput, DueDate, Estimate, type ProjectId } from '@tail/domain';
import type { Executor } from '../db/client.ts';
import { findMilestone, loadMilestones, MilestoneInput, type MilestoneRef } from './milestones.ts';

/** The planning fields issue create and update take. */
export const planningFields = {
  /** A milestone id or title; null removes it. */
  milestone: MilestoneInput.nullable().optional(),
  dueDate: DueDate.nullable().optional(),
  estimate: Estimate.nullable().optional(),
  /** `current`, a cycle number, or a cycle id; null takes the issue out of its cycle. */
  cycle: CycleRefInput.nullable().optional(),
};

/** The milestone a caller named, from the project's milestones. */
export async function resolveMilestone(
  db: Executor,
  projectId: ProjectId,
  ref: string | null | undefined,
): Promise<MilestoneRef | null | undefined> {
  if (ref === undefined || ref === null) return ref;
  const { id, title, state, dueDate } = findMilestone(await loadMilestones(db, projectId), ref);
  return { id, title, state, dueDate };
}

/** A milestone as an `issue.updated` event records it: its id and its title at the time. */
export const milestoneChange = (m: MilestoneRef | null) =>
  m ? { id: m.id, title: m.title } : null;
