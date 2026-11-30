import { writeDescription } from '@tail/domain';
import { z } from 'zod';
import { gitlabApi } from './gitlab-api.ts';
import type { ProjectApi } from './gitlab-labels.ts';
import { Issue, iidPath, issueBody, parse, toIssue, writeIssue } from './gitlab-records.ts';
import { type IssueProvider, type ProviderConnection, ProviderError } from './types.ts';

const User = z.object({ id: z.number().int(), username: z.string() });

const isNotFound = (error: unknown) => error instanceof ProviderError && error.kind === 'not_found';

/**
 * GitLab assigns by user id, so each username is looked up with `GET /users?username=`. A
 * username GitLab doesn't know is left out: it can't be assigned.
 */
async function userIds(
  fetcher: typeof fetch,
  connection: ProviderConnection,
  logins: readonly string[],
  signal?: AbortSignal,
): Promise<number[]> {
  const instance = gitlabApi(fetcher, { ...connection, repo: null }, signal);
  const ids: number[] = [];
  for (const login of logins) {
    const { data } = await instance.get('/users', { query: { username: login } });
    const [user] = parse(z.array(User), data);
    if (user) ids.push(user.id);
  }
  return ids;
}

/**
 * Creating and updating issues, and checking who may be assigned. GitLab Free keeps one assignee
 * of the ones sent; the read back says which, and sync takes that as GitLab's list.
 */
export function gitlabIssueWriteMethods(fetcher: typeof fetch, api: ProjectApi) {
  async function assigneeBody(
    connection: ProviderConnection,
    assignees: readonly string[] | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (assignees === undefined) return {};
    const ids = await userIds(fetcher, connection, assignees, signal);
    return { assignee_ids: ids.length === 0 ? [0] : ids };
  }

  return {
    async createIssue({ connection, signal, fields, tailId, copies, milestoneId }) {
      const client = api(connection, signal);
      const {
        state,
        closeReason: _reason,
        type: _type,
        assignees,
        milestone,
        dueDate,
        estimate,
        ...open
      } = fields;
      const people =
        assignees && assignees.length > 0 ? await assigneeBody(connection, assignees, signal) : {};
      const created = await writeIssue((body) => client.post('/issues', body), {
        ...issueBody(
          {
            ...open,
            body: writeDescription(open.body, { copies, tailId }),
            ...(milestone !== null && { milestone }),
            ...(dueDate !== null && { dueDate }),
            ...(estimate !== null && { estimate }),
          },
          milestoneId,
        ),
        ...people,
      });
      if (state === 'open') return created;
      const { data: closed } = await client.put(iidPath(created.externalId), {
        state_event: 'close',
      });
      return toIssue(parse(Issue, closed));
    },

    async updateIssue({ connection, signal, externalId, patch, copies, milestoneId }) {
      const client = api(connection, signal);
      const { closeReason: _reason, type: _type, assignees, ...carried } = patch;
      const fields =
        carried.body === undefined
          ? carried
          : { ...carried, body: writeDescription(carried.body, { copies }) };
      const people = await assigneeBody(connection, assignees, signal);
      return writeIssue((body) => client.put(iidPath(externalId), body), {
        ...issueBody(fields, milestoneId),
        ...people,
      });
    },

    async canAssign({ connection, signal, login }) {
      const [id] = await userIds(fetcher, connection, [login], signal);
      if (id === undefined) return false;
      try {
        await api(connection, signal).get(`/members/all/${id}`);
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
  } satisfies Partial<IssueProvider>;
}
