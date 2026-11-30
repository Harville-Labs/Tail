import type { UserId } from './ids.ts';

/** Provider logins compare without case, as GitHub and GitLab compare them. */
export function normalizeLogins(logins: readonly string[]): string[] {
  return [...new Set(logins.map((login) => login.toLowerCase()))].sort();
}

/**
 * Tail's side of an issue's provider assignees: the login linked to the Tail assignee, when the
 * provider may assign it, and the provider assignees Tail keeps without mapping.
 */
export function localAssignees(login: string | null, unmatched: readonly string[]): string[] {
  return normalizeLogins(login === null ? unmatched : [login, ...unmatched]);
}

export type AssigneeMapping = {
  assigneeId: UserId | null;
  /** The provider assignees that are not the Tail assignee, kept so nothing is dropped. */
  unmatched: string[];
};

/**
 * Maps a provider's assignees onto Tail's one assignee. The current assignee stays when the
 * provider still names them; otherwise the first login, in sorted order, linked to a project
 * member becomes the assignee. A Tail assignee the provider can't name (no linked account, or
 * not assignable there) stays when the provider names no member either. Every other login is
 * kept as unmatched, so `localAssignees` gives back exactly the provider's list.
 */
export function assigneeFromRemote(input: {
  remote: readonly string[];
  current: UserId | null;
  /** The current assignee's login on the provider, or null when the provider can't name them. */
  currentLogin: string | null;
  /** Linked logins of the project's members. */
  members: ReadonlyMap<string, UserId>;
}): AssigneeMapping {
  const logins = normalizeLogins(input.remote);
  const current = input.currentLogin?.toLowerCase() ?? null;
  const chosen =
    current !== null && logins.includes(current)
      ? current
      : (logins.find((login) => input.members.has(login)) ?? null);
  const unmatched = logins.filter((login) => login !== chosen);
  if (chosen === current && chosen !== null) return { assigneeId: input.current, unmatched };
  if (chosen !== null) return { assigneeId: input.members.get(chosen) ?? null, unmatched };
  return { assigneeId: current === null ? input.current : null, unmatched };
}
