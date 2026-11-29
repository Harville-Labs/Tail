import type { MilestoneFields } from '@tail/domain';
import { type ExternalMilestone, type IssueProvider, ProviderError } from '../providers/types.ts';

/** What the fake provider's parts share: its clock, its fault check, and its write log. */
export type FakeParts = {
  web: string;
  tick: (at?: Date) => Date;
  check: () => void;
  record: (kind: string, externalId: string) => void;
};

/** The fake provider's milestones. Deleting one takes it off every issue that has it. */
export function fakeMilestones(parts: FakeParts & { clear: (title: string) => void }) {
  const { web, tick, check, record, clear } = parts;
  const milestones = new Map<string, ExternalMilestone>();
  let next = 500;

  function save(externalId: string, fields: MilestoneFields, at?: Date) {
    const milestone: ExternalMilestone = {
      externalId,
      url: `${web}/milestone/${externalId}`,
      fields,
      updatedAt: tick(at),
    };
    milestones.set(externalId, milestone);
    return milestone;
  }

  const titled = (title: string | null) =>
    title === null ? undefined : [...milestones.values()].find((m) => m.fields.title === title);

  function remove(externalId: string) {
    const milestone = milestones.get(externalId);
    if (!milestone) return false;
    milestones.delete(externalId);
    clear(milestone.fields.title);
    return true;
  }

  const methods = {
    async listMilestones() {
      check();
      return [...milestones.values()];
    },
    async createMilestone({ fields }) {
      check();
      const milestone = save(String(next++), fields);
      record('createMilestone', milestone.externalId);
      return milestone;
    },
    async updateMilestone({ externalId, patch }) {
      check();
      const current = milestones.get(externalId);
      if (!current) throw new ProviderError('not_found', `No fake milestone ${externalId}.`);
      record('updateMilestone', externalId);
      return save(externalId, { ...current.fields, ...patch });
    },
    async deleteMilestone({ externalId }) {
      check();
      if (remove(externalId)) record('deleteMilestone', externalId);
    },
  } satisfies Partial<IssueProvider>;

  return {
    milestones,
    methods,
    titled,
    /** Sync must name the provider's own milestone for the title it sets. */
    assert(title: string | null, milestoneId: string | null) {
      const expected = titled(title)?.externalId ?? null;
      if (expected !== milestoneId) {
        throw new Error(
          `Milestone "${title}" is ${expected} on the fake, but sync sent ${milestoneId}.`,
        );
      }
    },
    /** A milestone someone made on the provider. */
    milestone(fields: Partial<MilestoneFields> & { title: string }, updatedAt?: Date) {
      const full = { description: '', dueDate: null, state: 'open' as const, ...fields };
      return save(String(next++), full, updatedAt);
    },
    /** An edit someone made to a milestone on the provider. */
    editMilestone(externalId: string, patch: Partial<MilestoneFields>, updatedAt?: Date) {
      const current = milestones.get(externalId);
      if (!current) throw new Error(`No fake milestone ${externalId}`);
      return save(externalId, { ...current.fields, ...patch }, updatedAt);
    },
    /** A milestone someone deleted on the provider. */
    removeMilestone(externalId: string) {
      if (!remove(externalId)) throw new Error(`No fake milestone ${externalId}`);
    },
  };
}
