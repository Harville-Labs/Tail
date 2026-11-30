import { ISSUE_TYPES, type IssueType, type SyncedFields } from '@tail/domain';
import type { IssueProvider } from '../providers/types.ts';

/**
 * The fake provider's assignees and issue types. `assignable` holds the logins `canAssign`
 * allows; a write keeps every login sent. A type the repository lacks is written as no type,
 * like GitHub with a Tail type the organization doesn't have.
 */
export function fakePeople(options: { types?: readonly IssueType[] }) {
  const assignable = new Set<string>();
  const types = new Set<IssueType>(options.types ?? ISSUE_TYPES);
  return {
    assignable,
    accept<T extends Partial<SyncedFields>>(fields: T): T {
      return fields.type != null && !types.has(fields.type) ? { ...fields, type: null } : fields;
    },
    methods: {
      async canAssign({ login }) {
        return assignable.has(login.toLowerCase());
      },
    } satisfies Partial<IssueProvider>,
  };
}
