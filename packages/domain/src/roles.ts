import { z } from 'zod';

export const INSTANCE_ROLES = ['admin', 'user'] as const;
export const InstanceRole = z.enum(INSTANCE_ROLES);
export type InstanceRole = z.infer<typeof InstanceRole>;

export const PROJECT_ROLES = ['owner', 'maintainer', 'member', 'reporter', 'viewer'] as const;
export const ProjectRole = z.enum(PROJECT_ROLES);
export type ProjectRole = z.infer<typeof ProjectRole>;
