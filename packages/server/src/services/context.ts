import {
  type Action,
  type Actor,
  allows,
  type IssueId,
  type ProjectAccess,
  type ProjectId,
  projectAccess,
  type UserActor,
  utcToday,
} from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import type { Auth } from '../auth.ts';
import type { BlobStore } from '../blobs/index.ts';
import type { Config } from '../config.ts';
import type { SecretBox } from '../crypto.ts';
import type { Database, Executor } from '../db/client.ts';
import { issues, memberships, projects } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import type { GitHubAppClient } from '../providers/github-app.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { ForbiddenError, NotFoundError } from './errors.ts';

export type ServiceContext = {
  db: Database;
  jobs: Pick<Jobs, 'enqueue' | 'schedule' | 'unschedule'>;
  secrets: SecretBox;
  auth: Auth;
  config: Config;
  blobs: BlobStore;
  /** For provider calls services make themselves: reading a GitLab account, converting an app. */
  fetch: typeof fetch;
  providers: ProviderRegistry;
  github: GitHubAppClient;
  /** The clock cycles read; the real one unless a test or a job run sets it. */
  now?: () => Date;
};

/** The instance's calendar date in UTC, which decides the current cycle. */
export function instanceToday(ctx: Pick<ServiceContext, 'now'>): string {
  return utcToday(ctx.now?.() ?? new Date());
}

export type ProjectRow = typeof projects.$inferSelect;

export async function loadAccess(
  db: Executor,
  actor: Actor,
  projectId: ProjectId,
): Promise<ProjectAccess> {
  if (actor.kind !== 'user') return projectAccess(actor, projectId, null);
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.projectId, projectId), eq(memberships.userId, actor.userId)));
  return projectAccess(actor, projectId, row?.role ?? null);
}

/**
 * Loads the project and checks the actor may take `action` in it. An actor with no access at
 * all gets the same not-found error as for a missing project, so ids and keys don't leak.
 */
export async function authorize(
  db: Executor,
  actor: Actor,
  projectId: ProjectId,
  action: Action,
): Promise<{ project: ProjectRow; access: ProjectAccess }> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  const access = project ? await loadAccess(db, actor, projectId) : { kind: 'none' as const };
  if (!project || access.kind === 'none') throw new NotFoundError('Project not found.');
  if (!allows(access, action)) throw new ForbiddenError(`You may not ${describe(action)}.`);
  return { project, access };
}

export async function issueProjectId(db: Executor, issueId: IssueId): Promise<ProjectId> {
  const [row] = await db
    .select({ projectId: issues.projectId })
    .from(issues)
    .where(eq(issues.id, issueId));
  if (!row) throw new NotFoundError('Issue not found.');
  return row.projectId;
}

export function requireUser(actor: Actor, what: string): UserActor {
  if (actor.kind !== 'user') throw new ForbiddenError(`Only a signed-in user may ${what}.`);
  return actor;
}

export function requireAdmin(actor: Actor, what: string): UserActor {
  const admin = requireUser(actor, what);
  if (admin.instanceRole !== 'admin') {
    throw new ForbiddenError(`Only an instance admin may ${what}.`);
  }
  return admin;
}

export function requireWriteScope(actor: UserActor, what: string): void {
  if (!actor.scopes.includes('write')) {
    throw new ForbiddenError(`This token is read-only, so it may not ${what}.`);
  }
}

const DESCRIPTIONS: Record<Action, string> = {
  'issue.read': 'read issues in this project',
  'comment.read': 'read comments in this project',
  'issue.create': 'create issues in this project',
  'comment.create': 'comment in this project',
  'issue.edit_own': 'edit issues you reported',
  'comment.edit_own': 'edit or delete your comments',
  'issue.edit': 'edit issues in this project',
  'issue.triage': 'triage issues in this project',
  'view.manage_shared': 'manage shared views in this project',
  'label.manage': 'manage labels in this project',
  'status.manage': 'manage statuses in this project',
  'milestone.manage': 'manage milestones in this project',
  'template.manage': 'manage issue templates in this project',
  'cycle.manage': 'manage cycles in this project',
  'intake.manage': 'manage intake keys in this project',
  'integration.manage': 'manage integrations in this project',
  'notification.manage': 'manage chat notifications in this project',
  'comment.delete': "delete other people's comments in this project",
  'issue.delete': 'delete issues in this project',
  'comment.edit': "edit other people's comments in this project",
  'member.manage': 'manage members of this project',
  'project.manage': 'manage this project',
};

function describe(action: Action): string {
  return DESCRIPTIONS[action];
}
