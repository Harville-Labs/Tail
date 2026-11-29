import type { LabelId, ProjectId, UserActor, UserId } from '@tail/domain';
import { InvalidInputError, type ProjectView, type Services } from '@tail/server';

export type ToolContext = { services: Services; actor: UserActor };

export function projectByKey({ services, actor }: ToolContext, key: string): Promise<ProjectView> {
  return services.projects.getByKey(actor, key);
}

export async function labelIds(
  { services, actor }: ToolContext,
  project: ProjectView,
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

/** Resolves "me", "none", a member's email, or a member's user id to an assignee. */
export async function assigneeId(
  { services, actor }: ToolContext,
  project: { id: ProjectId; key: string },
  value: string,
): Promise<UserId | null> {
  if (value === 'none') return null;
  if (value === 'me') return actor.userId;
  const wanted = value.toLowerCase();
  const members = await services.memberships.list(actor, project.id);
  const match = members.find((m) => m.userId === value || m.email.toLowerCase() === wanted);
  if (!match) {
    throw new InvalidInputError(
      `No member of ${project.key} has the email or user id "${value}". Use "me", "none", or a member's email.`,
    );
  }
  return match.userId;
}
