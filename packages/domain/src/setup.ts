import type { InstanceRole } from './roles.ts';

/**
 * Whether `/projects` should send someone to first-run setup: an instance admin on an instance
 * with no projects and no integrations, who has not skipped it.
 */
export function setupDue(input: {
  instanceRole: InstanceRole;
  projects: number;
  integrations: number;
  dismissed: boolean;
}): boolean {
  return (
    input.instanceRole === 'admin' &&
    input.projects === 0 &&
    input.integrations === 0 &&
    !input.dismissed
  );
}
