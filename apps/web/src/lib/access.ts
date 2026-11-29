import { type Action, can, type ProjectRole } from '@tail/domain';

/** Whether a project role may take an action; no role means no access. */
export function allowed(role: ProjectRole | null, action: Action): boolean {
  return role !== null && can(role, action);
}
