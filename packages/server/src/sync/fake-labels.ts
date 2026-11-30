import type { LabelFields } from '@tail/domain';
import { type ExternalLabel, type IssueProvider, ProviderError } from '../providers/types.ts';
import type { FakeParts } from './fake-milestones.ts';

/** The color Tail and the fake give a label made only by naming it on an issue. */
const DEFAULT_COLOR = '#8b8d98';

/**
 * The fake provider's labels, which behave like GitHub's: names are unique ignoring case, a label
 * is addressed by its name, naming a missing label on an issue creates it, and renaming or
 * deleting one changes every issue that has it without touching their update times.
 */
export function fakeLabels(
  parts: Pick<FakeParts, 'check' | 'record'> & {
    relabel: (from: string, to: string | null) => void;
  },
) {
  const { check, record, relabel } = parts;
  const labels = new Map<string, ExternalLabel>();
  let next = 900;

  const named = (name: string) =>
    [...labels.values()].find((l) => l.fields.name.toLowerCase() === name.toLowerCase());

  function add(fields: LabelFields, readOnly = false): ExternalLabel {
    if (named(fields.name)) {
      throw new ProviderError('invalid', `A fake label named "${fields.name}" already exists.`);
    }
    const label = { externalId: String(next++), fields, ...(readOnly && { readOnly }) };
    labels.set(label.externalId, label);
    return label;
  }

  function change(label: ExternalLabel, patch: Partial<LabelFields>): ExternalLabel {
    const taken = patch.name === undefined ? undefined : named(patch.name);
    if (taken && taken.externalId !== label.externalId) {
      throw new ProviderError('invalid', `A fake label named "${patch.name}" already exists.`);
    }
    const changed = { ...label, fields: { ...label.fields, ...patch } };
    labels.set(label.externalId, changed);
    if (patch.name !== undefined && patch.name !== label.fields.name) {
      relabel(label.fields.name, patch.name);
    }
    return changed;
  }

  function remove(label: ExternalLabel) {
    labels.delete(label.externalId);
    relabel(label.fields.name, null);
  }

  const methods = {
    async listLabels() {
      check();
      return [...labels.values()];
    },
    async createLabel({ fields }) {
      check();
      const label = add(fields);
      record('createLabel', label.externalId);
      return label;
    },
    async updateLabel({ name, patch }) {
      check();
      const label = named(name);
      if (!label) throw new ProviderError('not_found', `No fake label "${name}".`);
      if (label.readOnly) throw new ProviderError('forbidden', `"${name}" is a group label.`);
      record('updateLabel', label.externalId);
      return change(label, patch);
    },
    async deleteLabel({ name }) {
      check();
      const label = named(name);
      if (!label) return;
      if (label.readOnly) throw new ProviderError('forbidden', `"${name}" is a group label.`);
      record('deleteLabel', label.externalId);
      remove(label);
    },
  } satisfies Partial<IssueProvider>;

  function existing(externalId: string): ExternalLabel {
    const label = labels.get(externalId);
    if (!label) throw new Error(`No fake label ${externalId}`);
    return label;
  }

  return {
    labels,
    methods,
    /** Creates the labels an issue names that the repository doesn't have yet. */
    ensure(names: readonly string[]) {
      for (const name of names) {
        if (!named(name)) add({ name, color: DEFAULT_COLOR, description: '' });
      }
    },
    /** A label someone made on the provider; a read-only one is like a GitLab group label. */
    label: ({ readOnly, ...fields }: Partial<LabelFields> & { name: string; readOnly?: boolean }) =>
      add({ color: DEFAULT_COLOR, description: '', ...fields }, readOnly),
    /** An edit someone made to a label on the provider. */
    editLabel: (externalId: string, patch: Partial<LabelFields>) =>
      change(existing(externalId), patch),
    /** A label someone deleted on the provider. */
    removeLabel: (externalId: string) => remove(existing(externalId)),
  };
}
