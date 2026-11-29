import { PROVIDER_LABELS } from '@tail/domain';
import type { JobPayload } from '../jobs/index.ts';
import { recordSyncAudit } from '../services/sync-audit.ts';
import { rememberRefused } from './carried.ts';
import type { SyncEnv } from './context.ts';

/** The comment left on a provider issue Tail closed because it could not delete it. */
export function refusedDeleteComment(env: SyncEnv): string {
  const name = PROVIDER_LABELS[env.integration.provider];
  return `This issue was deleted in Tail. ${name} did not let Tail delete it, so Tail closed it instead.`;
}

/**
 * Deletes a deleted Tail issue's copy in one repository. When the provider refuses, which GitHub
 * does unless the app may administer the repository, Tail remembers it, stops trying there, and
 * closes the copy as not planned with a comment saying why, once. A copy already gone is done.
 */
export async function deleteRemoteIssue(
  env: SyncEnv,
  payload: JobPayload<'sync.delete-issue'>,
): Promise<void> {
  const { connection } = env;
  if (!env.integration.unsupportedFields.includes('issue.delete')) {
    const result = await env.provider.deleteIssue({ connection, externalId: payload.externalId });
    if (result === 'deleted') return;
    await rememberRefused(env, ['issue.delete']);
  }
  const current = await env.provider.getIssue({ connection, externalId: payload.externalId });
  if (!current) return;
  const comments = await env.provider.listComments({
    connection,
    issueExternalId: payload.externalId,
  });
  if (comments.some((comment) => comment.tailId === payload.issueId)) return;
  const { state, closeReason } = current.fields;
  if (state === 'open' || (closeReason !== undefined && closeReason !== 'not_planned')) {
    await env.provider.updateIssue({
      connection,
      externalId: payload.externalId,
      patch:
        state === 'open'
          ? { state: 'closed', closeReason: 'not_planned' }
          : { closeReason: 'not_planned' },
      copies: current.copies,
    });
  }
  await env.provider.createComment({
    connection,
    issueExternalId: payload.externalId,
    body: refusedDeleteComment(env),
    tailId: payload.issueId,
  });
  await recordSyncAudit(env.db, {
    projectId: env.projectId,
    integrationId: env.integration.id,
    kind: 'issue.delete_refused',
    subject: payload.subject,
    externalUrl: payload.externalUrl,
  });
}
