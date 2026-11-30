import { describe, expect, test } from 'bun:test';
import type { Actor } from './actor.ts';
import { IntakeKeyId, IntegrationId, ProjectId, UserId } from './ids.ts';
import {
  ACTIONS,
  type Action,
  allows,
  can,
  effectiveRole,
  PERMISSIONS,
  projectAccess,
} from './permissions.ts';
import { PROJECT_ROLES, type ProjectRole } from './roles.ts';

const docTable: Record<Action, readonly ProjectRole[]> = {
  'issue.read': ['owner', 'maintainer', 'member', 'reporter', 'viewer'],
  'comment.read': ['owner', 'maintainer', 'member', 'reporter', 'viewer'],
  'issue.create': ['owner', 'maintainer', 'member', 'reporter'],
  'comment.create': ['owner', 'maintainer', 'member', 'reporter'],
  'issue.edit_own': ['owner', 'maintainer', 'member', 'reporter'],
  'comment.edit_own': ['owner', 'maintainer', 'member', 'reporter'],
  'issue.edit': ['owner', 'maintainer', 'member'],
  'issue.triage': ['owner', 'maintainer', 'member'],
  'view.manage_shared': ['owner', 'maintainer', 'member'],
  'label.manage': ['owner', 'maintainer'],
  'status.manage': ['owner', 'maintainer'],
  'milestone.manage': ['owner', 'maintainer'],
  'template.manage': ['owner', 'maintainer'],
  'cycle.manage': ['owner', 'maintainer'],
  'intake.manage': ['owner', 'maintainer'],
  'integration.manage': ['owner', 'maintainer'],
  'notification.manage': ['owner', 'maintainer'],
  'comment.delete': ['owner', 'maintainer'],
  'issue.delete': ['owner'],
  'comment.edit': [],
  'member.manage': ['owner'],
  'project.manage': ['owner'],
};

const projectId = ProjectId.parse('0193a0d2-0000-7000-8000-000000000001');
const otherProject = ProjectId.parse('0193a0d2-0000-7000-8000-000000000002');

describe('can', () => {
  for (const role of PROJECT_ROLES) {
    for (const action of ACTIONS) {
      const expected = docTable[action].includes(role);
      test(`${role} ${expected ? 'may' : 'may not'} ${action}`, () => {
        expect(can(role, action)).toBe(expected);
      });
    }
  }

  test('each role holds every permission of the roles below it', () => {
    for (let i = 1; i < PROJECT_ROLES.length; i++) {
      const higher = PROJECT_ROLES[i - 1];
      const lower = PROJECT_ROLES[i];
      if (!higher || !lower) throw new Error('role order is broken');
      for (const action of PERMISSIONS[lower]) expect(can(higher, action)).toBe(true);
    }
  });
});

describe('effectiveRole', () => {
  test('an instance admin acts as owner of every project, member or not', () => {
    expect(effectiveRole('admin', null)).toBe('owner');
    expect(effectiveRole('admin', 'viewer')).toBe('owner');
  });

  test('a user has their membership role, or none', () => {
    expect(effectiveRole('user', 'reporter')).toBe('reporter');
    expect(effectiveRole('user', null)).toBeNull();
  });
});

describe('projectAccess and allows', () => {
  const intake: Actor = {
    kind: 'intake',
    intakeKeyId: IntakeKeyId.parse('0193a0d2-0000-7000-8000-00000000000a'),
    projectId,
  };
  const sync: Actor = {
    kind: 'sync',
    integrationId: IntegrationId.parse('0193a0d2-0000-7000-8000-00000000000b'),
    projectId,
  };

  test('an intake actor may only create issues in its own project', () => {
    const own = projectAccess(intake, projectId, null);
    for (const action of ACTIONS) expect(allows(own, action)).toBe(action === 'issue.create');
    const other = projectAccess(intake, otherProject, null);
    for (const action of ACTIONS) expect(allows(other, action)).toBe(false);
  });

  test('a sync actor may read, create, edit, and delete issues and comments in its own project only', () => {
    const own = projectAccess(sync, projectId, null);
    expect(allows(own, 'issue.create')).toBe(true);
    expect(allows(own, 'issue.edit')).toBe(true);
    expect(allows(own, 'comment.create')).toBe(true);
    expect(allows(own, 'milestone.manage')).toBe(true);
    expect(allows(own, 'issue.delete')).toBe(true);
    expect(allows(own, 'comment.edit')).toBe(true);
    expect(allows(own, 'comment.delete')).toBe(true);
    expect(allows(own, 'comment.edit_own')).toBe(false);
    expect(allows(own, 'member.manage')).toBe(false);
    expect(allows(projectAccess(sync, otherProject, null), 'issue.read')).toBe(false);
  });

  test('a user without a membership has no access', () => {
    const user: Actor = {
      kind: 'user',
      userId: UserId.parse('0193a0d2-0000-7000-8000-00000000000c'),
      instanceRole: 'user',
      via: 'web',
      scopes: ['read', 'write'],
    };
    expect(projectAccess(user, projectId, null)).toEqual({ kind: 'none' });
    expect(allows(projectAccess(user, projectId, 'viewer'), 'issue.read')).toBe(true);
  });

  test('a read-only token may read but not write, whatever the role', () => {
    const token: Actor = {
      kind: 'user',
      userId: UserId.parse('0193a0d2-0000-7000-8000-00000000000d'),
      instanceRole: 'admin',
      via: 'api',
      scopes: ['read'],
    };
    const access = projectAccess(token, projectId, null);
    for (const action of ACTIONS) {
      expect(allows(access, action)).toBe(action === 'issue.read' || action === 'comment.read');
    }
  });
});
