import {
  type AssigneeMapping,
  assigneeFromRemote,
  normalizeLogins,
  type UserId,
} from '@tail/domain';
import { linkedLogin, linkedMembers } from '../services/account-link-queries.ts';
import type { SyncEnv } from './context.ts';

/**
 * The Tail assignee's login on this integration's provider: the account they linked there, when
 * the repository lets it be assigned. Null when the provider can't name them, so the merge
 * leaves them out and they stay only in Tail. `canAssign` is asked once per login per run.
 */
export async function assignableLogin(env: SyncEnv, assigneeId: UserId | null) {
  if (!assigneeId) return null;
  const { provider, baseUrl } = env.integration;
  const login = await linkedLogin(env.db, assigneeId, provider, baseUrl);
  if (!login) return null;
  let assignable = env.memo.assignable.get(login);
  if (assignable === undefined) {
    assignable = await env.provider.canAssign({ connection: env.connection, login });
    env.memo.assignable.set(login, assignable);
  }
  return assignable ? login : null;
}

/** Maps the provider's assignees onto Tail's one assignee, through the project's linked members. */
export async function mapAssignees(
  env: SyncEnv,
  logins: readonly string[],
  current: { assigneeId: UserId | null; login: string | null },
): Promise<AssigneeMapping> {
  const { provider, baseUrl } = env.integration;
  const members = await linkedMembers(
    env.db,
    env.projectId,
    provider,
    baseUrl,
    normalizeLogins(logins),
  );
  return assigneeFromRemote({
    remote: logins,
    current: current.assigneeId,
    currentLogin: current.login,
    members,
  });
}
