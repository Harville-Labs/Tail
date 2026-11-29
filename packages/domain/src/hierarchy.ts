import { z } from 'zod';
import { IssueId, type ProjectId } from './ids.ts';
import { isClosedCategory, type StatusCategory } from './status.ts';

/** Why an issue can't take a parent, or null when it can. */
export function parentProblem(input: {
  child: { id: IssueId; projectId: ProjectId };
  parent: { id: IssueId; projectId: ProjectId };
  /** The proposed parent's ancestors, nearest first. */
  parentAncestors: readonly IssueId[];
}): string | null {
  const { child, parent, parentAncestors } = input;
  if (child.id === parent.id) return 'An issue cannot be its own parent.';
  if (child.projectId !== parent.projectId) {
    return 'A parent must be an issue in the same project.';
  }
  if (parentAncestors.includes(child.id)) {
    return 'That parent is already a sub-issue of this issue, so it would make a loop.';
  }
  return null;
}

export const RELATION_KINDS = ['blocks', 'duplicates'] as const;
export const RelationKind = z.enum(RELATION_KINDS);
export type RelationKind = z.infer<typeof RelationKind>;

/** A relation as one issue sees it: the stored direction or its reverse. */
export const RELATION_SIDES = ['blocks', 'blocked_by', 'duplicate_of', 'duplicated_by'] as const;
export const RelationSide = z.enum(RELATION_SIDES);
export type RelationSide = z.infer<typeof RelationSide>;

export const RELATION_SIDE_LABELS: Record<RelationSide, string> = {
  blocks: 'Blocks',
  blocked_by: 'Blocked by',
  duplicate_of: 'Duplicate of',
  duplicated_by: 'Duplicated by',
};

/** The stored `from → to` row a side names, with `issue` the one the side is read from. */
export function storedRelation(
  side: RelationSide,
  issue: IssueId,
  other: IssueId,
): { from: IssueId; to: IssueId; kind: RelationKind } {
  switch (side) {
    case 'blocks':
      return { from: issue, to: other, kind: 'blocks' };
    case 'blocked_by':
      return { from: other, to: issue, kind: 'blocks' };
    case 'duplicate_of':
      return { from: issue, to: other, kind: 'duplicates' };
    case 'duplicated_by':
      return { from: other, to: issue, kind: 'duplicates' };
    default: {
      const _exhaustive: never = side;
      return _exhaustive;
    }
  }
}

/** How a stored relation reads from `viewer`, one of its ends. */
export function sideFor(kind: RelationKind, viewerIsFrom: boolean): RelationSide {
  if (kind === 'blocks') return viewerIsFrom ? 'blocks' : 'blocked_by';
  return viewerIsFrom ? 'duplicate_of' : 'duplicated_by';
}

/** Why two issues can't be related this way, or null when they can. */
export function relationProblem(input: {
  from: IssueId;
  to: IssueId;
  kind: RelationKind;
  /** What `from` already duplicates, for a duplicates relation. */
  fromDuplicates: IssueId | null;
}): string | null {
  if (input.from === input.to) return 'An issue cannot be related to itself.';
  if (input.kind === 'duplicates' && input.fromDuplicates && input.fromDuplicates !== input.to) {
    return 'An issue can be a duplicate of only one issue. Remove the other one first.';
  }
  return null;
}

/** Whether any of an issue's blockers is still open. */
export function isBlocked(blockers: readonly { category: StatusCategory }[]): boolean {
  return blockers.some((blocker) => !isClosedCategory(blocker.category));
}

/**
 * A provider issue as sync compares relations: its repository path and number, lowercased so a
 * renamed owner's case doesn't read as a change, like `acme/app#12`.
 */
export const IssueRef = z
  .string()
  .regex(
    /^[^\s#]+#[1-9][0-9]*$/,
    'An issue reference is a repository path and number, like acme/app#12.',
  )
  .transform((ref) => ref.toLowerCase());
export type IssueRef = z.infer<typeof IssueRef>;

export function issueRef(repo: string, number: number): IssueRef {
  return `${repo}#${number}`.toLowerCase();
}

export function parseIssueRef(ref: string): { repo: string; number: number } | null {
  const at = ref.lastIndexOf('#');
  const number = Number(ref.slice(at + 1));
  if (at <= 0 || !Number.isSafeInteger(number) || number < 1) return null;
  return { repo: ref.slice(0, at), number };
}

export function normalizeRefs(refs: readonly string[]): IssueRef[] {
  return [...new Set(refs.map((ref) => ref.toLowerCase()))].sort();
}

/** How the other issue in an `issue.related` event stands to the issue the event is on. */
export const RELATED_AS = ['parent', 'sub_issue', ...RELATION_SIDES] as const;
export const RelatedAs = z.enum(RELATED_AS);
export type RelatedAs = z.infer<typeof RelatedAs>;

/**
 * The payload of an `issue.related` event. It names the other issue by key only, since some
 * readers of this issue may not be able to read the other one.
 */
export const RelatedPayload = z.object({
  relation: RelatedAs,
  action: z.enum(['added', 'removed']),
  issue: z.object({ id: IssueId, key: z.string() }),
});
export type RelatedPayload = z.infer<typeof RelatedPayload>;

type Phrase = (subject: string, other: string) => string;

const RELATED_TEXT: Record<RelatedAs, { added: Phrase; removed: Phrase }> = {
  parent: {
    added: (s, o) => `made ${s} a sub-issue of ${o}`,
    removed: (s, o) => `removed ${s} from ${o}`,
  },
  sub_issue: {
    added: (s, o) => `added sub-issue ${o} to ${s}`,
    removed: (s, o) => `removed sub-issue ${o} from ${s}`,
  },
  blocks: {
    added: (s, o) => `marked ${s} as blocking ${o}`,
    removed: (s, o) => `marked ${s} as no longer blocking ${o}`,
  },
  blocked_by: {
    added: (s, o) => `marked ${s} as blocked by ${o}`,
    removed: (s, o) => `marked ${s} as no longer blocked by ${o}`,
  },
  duplicate_of: {
    added: (s, o) => `closed ${s} as a duplicate of ${o}`,
    removed: (s, o) => `marked ${s} as not a duplicate of ${o}`,
  },
  duplicated_by: {
    added: (s, o) => `marked ${o} as a duplicate of ${s}`,
    removed: (s, o) => `marked ${o} as not a duplicate of ${s}`,
  },
};

/** What a relation event did, as a phrase after the actor's name, naming the issue `subject`. */
export function describeRelated(payload: RelatedPayload, subject = 'this issue'): string {
  return RELATED_TEXT[payload.relation][payload.action](subject, payload.issue.key);
}
