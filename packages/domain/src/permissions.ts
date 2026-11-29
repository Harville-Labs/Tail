import { z } from 'zod';
import type { Actor } from './actor.ts';
import type { ProjectId } from './ids.ts';
import type { InstanceRole, ProjectRole } from './roles.ts';

export const ACTIONS = [
  'issue.read',
  'comment.read',
  'issue.create',
  'comment.create',
  'issue.edit_own',
  'comment.edit_own',
  'issue.edit',
  'issue.triage',
  'view.manage_shared',
  'label.manage',
  'status.manage',
  'milestone.manage',
  'template.manage',
  'cycle.manage',
  'intake.manage',
  'integration.manage',
  'notification.manage',
  'comment.delete',
  'issue.delete',
  'comment.edit',
  'member.manage',
  'project.manage',
] as const;
export type Action = (typeof ACTIONS)[number];

export const API_SCOPES = ['read', 'write'] as const;
export const ApiScope = z.enum(API_SCOPES);
export type ApiScope = z.infer<typeof ApiScope>;

const READ_ACTIONS: ReadonlySet<Action> = new Set(['issue.read', 'comment.read']);

export function scopeFor(action: Action): ApiScope {
  return READ_ACTIONS.has(action) ? 'read' : 'write';
}

const VIEWER: readonly Action[] = ['issue.read', 'comment.read'];
const REPORTER: readonly Action[] = [
  ...VIEWER,
  'issue.create',
  'comment.create',
  'issue.edit_own',
  'comment.edit_own',
];
const MEMBER: readonly Action[] = [...REPORTER, 'issue.edit', 'issue.triage', 'view.manage_shared'];
const MAINTAINER: readonly Action[] = [
  ...MEMBER,
  'label.manage',
  'status.manage',
  'milestone.manage',
  'template.manage',
  'cycle.manage',
  'intake.manage',
  'integration.manage',
  'notification.manage',
  'comment.delete',
];
const OWNER: readonly Action[] = [...MAINTAINER, 'issue.delete', 'member.manage', 'project.manage'];

export const PERMISSIONS: Record<ProjectRole, ReadonlySet<Action>> = {
  owner: new Set(OWNER),
  maintainer: new Set(MAINTAINER),
  member: new Set(MEMBER),
  reporter: new Set(REPORTER),
  viewer: new Set(VIEWER),
};

export const INTAKE_ACTIONS: ReadonlySet<Action> = new Set(['issue.create']);

export const SYNC_ACTIONS: ReadonlySet<Action> = new Set([
  'issue.read',
  'issue.create',
  'issue.edit',
  'issue.triage',
  'comment.read',
  'comment.create',
  'issue.delete',
  'comment.edit',
  'comment.delete',
  'label.manage',
  'milestone.manage',
]);

export function can(role: ProjectRole, action: Action): boolean {
  return PERMISSIONS[role].has(action);
}

export function effectiveRole(
  instanceRole: InstanceRole,
  membership: ProjectRole | null,
): ProjectRole | null {
  return instanceRole === 'admin' ? 'owner' : membership;
}

export type ProjectAccess =
  | { kind: 'role'; role: ProjectRole; scopes: readonly ApiScope[] }
  | { kind: 'intake' }
  | { kind: 'sync' }
  | { kind: 'none' };

export function projectAccess(
  actor: Actor,
  projectId: ProjectId,
  membership: ProjectRole | null,
): ProjectAccess {
  switch (actor.kind) {
    case 'user': {
      const role = effectiveRole(actor.instanceRole, membership);
      return role ? { kind: 'role', role, scopes: actor.scopes } : { kind: 'none' };
    }
    case 'intake':
      return actor.projectId === projectId ? { kind: 'intake' } : { kind: 'none' };
    case 'sync':
      return actor.projectId === projectId ? { kind: 'sync' } : { kind: 'none' };
    default: {
      const _exhaustive: never = actor;
      return _exhaustive;
    }
  }
}

export function allows(access: ProjectAccess, action: Action): boolean {
  switch (access.kind) {
    case 'role':
      return can(access.role, action) && access.scopes.includes(scopeFor(action));
    case 'intake':
      return INTAKE_ACTIONS.has(action);
    case 'sync':
      return SYNC_ACTIONS.has(action);
    case 'none':
      return false;
    default: {
      const _exhaustive: never = access;
      return _exhaustive;
    }
  }
}
