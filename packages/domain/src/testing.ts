import { StatusId } from './ids.ts';
import {
  boardOrder,
  DEFAULT_STATUSES,
  type ProjectStatus,
  type StatusCategory,
  type StatusRef,
  toWorkflow,
  type Workflow,
} from './status.ts';

const fakeId = (n: number) =>
  StatusId.parse(`0190f1a2-0000-7000-8000-${String(n).padStart(12, '0')}`);

/**
 * A project's statuses for tests, in board order: the defaults, then `extra` appended to their
 * categories. Ids are stable, so tests can compare whole statuses.
 */
export function testStatuses(
  extra: readonly { name: string; category: StatusCategory }[] = [],
  options: { without?: readonly string[] } = {},
): ProjectStatus[] {
  const all = [...DEFAULT_STATUSES, ...extra.map((s) => ({ ...s, color: '#8b8d98' }))];
  const positions = new Map<StatusCategory, number>();
  const statuses = all
    .map((s, i) => {
      const position = positions.get(s.category) ?? 0;
      positions.set(s.category, position + 1);
      return { id: fakeId(i + 1), name: s.name, category: s.category, color: s.color, position };
    })
    .filter((s) => !options.without?.includes(s.name));
  return boardOrder(statuses);
}

export function testWorkflow(...args: Parameters<typeof testStatuses>): Workflow {
  return toWorkflow(testStatuses(...args));
}

/** The status named `name` in `statuses`; throws when there is none. */
export function statusNamed(statuses: readonly ProjectStatus[], name: string): ProjectStatus {
  const found = statuses.find((s) => s.name === name);
  if (!found) throw new Error(`No status named ${name}.`);
  return found;
}

/** A default status by name, as issues and events refer to it. */
export function statusRef(name: string): StatusRef {
  const { id, category } = statusNamed(testStatuses(), name);
  return { id, name, category };
}
