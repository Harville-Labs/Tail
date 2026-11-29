import {
  type LabelId,
  type ProjectId,
  type ProjectStatus,
  SavedViewId,
  type UserActor,
  type UserId,
} from '@tail/domain';
import {
  findStatus,
  InvalidInputError,
  type LabelView,
  NotFoundError,
  type ProjectView,
  type SavedView,
  type Services,
} from '@tail/server';

export type ToolContext = { services: Services; actor: UserActor };

type ProjectRef = { id: ProjectId; key: string };

export function projectByKey({ services, actor }: ToolContext, key: string): Promise<ProjectView> {
  return services.projects.getByKey(actor, key);
}

export async function labelByName(
  { services, actor }: ToolContext,
  project: ProjectRef,
  name: string,
): Promise<LabelView> {
  const known = await services.labels.list(actor, project.id);
  const found = known.find((label) => label.name.toLowerCase() === name.toLowerCase());
  if (!found) {
    const available = known.map((label) => label.name).join(', ') || 'none yet';
    throw new InvalidInputError(
      `${project.key} has no label named "${name}". Labels in ${project.key}: ${available}.`,
    );
  }
  return found;
}

export async function labelIds(
  { services, actor }: ToolContext,
  project: ProjectRef,
  names: readonly string[],
): Promise<LabelId[]> {
  const known = await services.labels.list(actor, project.id);
  const byName = new Map(known.map((label) => [label.name.toLowerCase(), label.id]));
  const missing = names.filter((name) => !byName.has(name.toLowerCase()));
  if (missing.length > 0) {
    const available = known.map((label) => label.name).join(', ') || 'none yet';
    throw new InvalidInputError(
      `${project.key} has no label named ${missing.map((n) => `"${n}"`).join(', ')}. Labels in ${project.key}: ${available}.`,
    );
  }
  return names.flatMap((name) => byName.get(name.toLowerCase()) ?? []);
}

export async function statusByName(
  { services, actor }: ToolContext,
  project: ProjectRef,
  name: string,
): Promise<ProjectStatus> {
  return findStatus(await services.statuses.list(actor, project.id), name);
}

/** Resolves "me", "none", or a member's email, exact name, or user id to an assignee. */
export async function assigneeId(
  { services, actor }: ToolContext,
  project: ProjectRef,
  value: string,
): Promise<UserId | null> {
  if (value === 'none') return null;
  if (value === 'me') return actor.userId;
  const wanted = value.trim().toLowerCase();
  const members = await services.memberships.list(actor, project.id);
  const byEmail = members.find((m) => m.userId === value || m.email.toLowerCase() === wanted);
  if (byEmail) return byEmail.userId;
  const byName = members.filter((m) => m.name.trim().toLowerCase() === wanted);
  if (byName.length > 1) {
    throw new InvalidInputError(
      `More than one member of ${project.key} is named "${value}". Use their email instead.`,
    );
  }
  const [match] = byName;
  if (!match) {
    throw new InvalidInputError(
      `No member of ${project.key} has the email or name "${value}". Use "me", "none", or a member's email; list_members lists them.`,
    );
  }
  return match.userId;
}

/**
 * A saved view by id, or by name among the views the caller sees: a project's list and board
 * views with `project`, or the caller's My issues views without it. The caller's own view wins
 * over a shared one with the same name.
 */
export async function viewByRef(
  { services, actor }: ToolContext,
  ref: string,
  project: ProjectRef | null,
): Promise<SavedView> {
  const id = SavedViewId.safeParse(ref);
  if (id.success) return services.views.get(actor, id.data);
  const scopes = project
    ? (['list', 'board'] as const).map((page) => ({ projectId: project.id, page }))
    : [{ projectId: null, page: 'my-issues' as const }];
  const visible = (await Promise.all(scopes.map((s) => services.views.list(actor, s)))).flat();
  const named = visible.filter((v) => v.name.toLowerCase() === ref.trim().toLowerCase());
  const mine = named.filter((v) => v.owner.id === actor.userId);
  const candidates = mine.length > 0 ? mine : named;
  const [only] = candidates;
  const where = project ? `in ${project.key}` : 'in My issues';
  if (candidates.length > 1) {
    throw new InvalidInputError(
      `More than one view ${where} is named "${ref}": ${candidates.map((v) => `${v.page} view id ${v.id}`).join(', ')}. Pass the id.`,
    );
  }
  if (!only) {
    throw new NotFoundError(
      `No saved view ${where} is named "${ref}". list_views lists them${project ? '' : '; pass project for a project view'}.`,
    );
  }
  return only;
}
