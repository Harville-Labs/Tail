import { z } from 'zod';
import { type IssueStatus, isClosed } from './issue.ts';

export const SYNC_STATES = ['open', 'closed'] as const;
export const SyncState = z.enum(SYNC_STATES);
export type SyncState = z.infer<typeof SyncState>;

export function normalizeLabels(names: readonly string[]): string[] {
  return [...new Set(names)].sort();
}

export const SyncedFields = z.object({
  title: z.string(),
  body: z.string(),
  state: SyncState,
  labels: z.array(z.string()).transform(normalizeLabels),
});
export type SyncedFields = z.infer<typeof SyncedFields>;
export type SyncedField = keyof SyncedFields;

export type SyncSide = { fields: SyncedFields; updatedAt: Date };

export type SyncConflict = {
  [F in SyncedField]: {
    field: F;
    local: SyncedFields[F];
    remote: SyncedFields[F];
    winner: 'local' | 'remote';
  };
}[SyncedField];

export type MergeResult = {
  toLocal: Partial<SyncedFields>;
  toRemote: Partial<SyncedFields>;
  nextBase: SyncedFields;
  conflicts: SyncConflict[];
};

type FieldOutcome<T> =
  | { kind: 'same'; value: T }
  | { kind: 'local'; value: T }
  | { kind: 'remote'; value: T }
  | { kind: 'conflict'; value: T; winner: 'local' | 'remote' };

function mergeField<T>(
  base: T,
  local: T,
  remote: T,
  equal: (a: T, b: T) => boolean,
  localWinsTies: boolean,
): FieldOutcome<T> {
  const localChanged = !equal(local, base);
  const remoteChanged = !equal(remote, base);
  if (!localChanged && !remoteChanged) return { kind: 'same', value: base };
  if (localChanged && !remoteChanged) return { kind: 'local', value: local };
  if (!localChanged && remoteChanged) return { kind: 'remote', value: remote };
  if (equal(local, remote)) return { kind: 'same', value: local };
  return localWinsTies
    ? { kind: 'conflict', value: local, winner: 'local' }
    : { kind: 'conflict', value: remote, winner: 'remote' };
}

const sameValue = <T>(a: T, b: T): boolean => a === b;
const sameLabels = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((name, i) => name === b[i]);

/**
 * Three-way merge of the synced fields (ADR 0002). A field changed on one side takes that
 * side's value; a field changed on both sides to different values takes the side with the
 * later `updatedAt`, and Tail wins an exact tie.
 */
export function merge(base: SyncedFields, local: SyncSide, remote: SyncSide): MergeResult {
  const localWins = local.updatedAt.getTime() >= remote.updatedAt.getTime();
  const b = { ...base, labels: normalizeLabels(base.labels) };
  const l = { ...local.fields, labels: normalizeLabels(local.fields.labels) };
  const r = { ...remote.fields, labels: normalizeLabels(remote.fields.labels) };

  const title = mergeField(b.title, l.title, r.title, sameValue, localWins);
  const body = mergeField(b.body, l.body, r.body, sameValue, localWins);
  const state = mergeField(b.state, l.state, r.state, sameValue, localWins);
  const labels = mergeField(b.labels, l.labels, r.labels, sameLabels, localWins);

  const result: MergeResult = {
    toLocal: {},
    toRemote: {},
    nextBase: { title: title.value, body: body.value, state: state.value, labels: labels.value },
    conflicts: [],
  };
  apply(result, 'title', title);
  apply(result, 'body', body);
  apply(result, 'state', state);
  apply(result, 'labels', labels);
  if (title.kind === 'conflict') {
    result.conflicts.push({
      field: 'title',
      local: l.title,
      remote: r.title,
      winner: title.winner,
    });
  }
  if (body.kind === 'conflict') {
    result.conflicts.push({ field: 'body', local: l.body, remote: r.body, winner: body.winner });
  }
  if (state.kind === 'conflict') {
    result.conflicts.push({
      field: 'state',
      local: l.state,
      remote: r.state,
      winner: state.winner,
    });
  }
  if (labels.kind === 'conflict') {
    result.conflicts.push({
      field: 'labels',
      local: l.labels,
      remote: r.labels,
      winner: labels.winner,
    });
  }
  return result;
}

function apply<F extends SyncedField>(
  result: MergeResult,
  field: F,
  outcome: FieldOutcome<SyncedFields[F]>,
): void {
  switch (outcome.kind) {
    case 'same':
      return;
    case 'local':
      result.toRemote[field] = outcome.value;
      return;
    case 'remote':
      result.toLocal[field] = outcome.value;
      return;
    case 'conflict':
      if (outcome.winner === 'local') result.toRemote[field] = outcome.value;
      else result.toLocal[field] = outcome.value;
      return;
    default: {
      const _exhaustive: never = outcome;
      throw new Error(`Unhandled merge outcome ${JSON.stringify(_exhaustive)}`);
    }
  }
}

export function toSyncState(status: IssueStatus): SyncState {
  return isClosed(status) ? 'closed' : 'open';
}

/**
 * Maps a provider's open/closed state onto a Tail status. A status that already agrees with
 * the state is kept, so closing on GitHub leaves a `canceled` issue canceled.
 */
export function statusForSyncState(state: SyncState, current: IssueStatus): IssueStatus {
  if (toSyncState(current) === state) return current;
  return state === 'closed' ? 'done' : 'todo';
}
