import type { ProjectRole } from '@tail/domain';

export const ROLE_LABELS: Record<ProjectRole, string> = {
  owner: 'Owner',
  maintainer: 'Maintainer',
  member: 'Member',
  reporter: 'Reporter',
  viewer: 'Viewer',
};

export const ROLE_DESCRIPTIONS: Record<ProjectRole, string> = {
  owner: 'Everything a maintainer can, plus delete issues, manage members, and change the project.',
  maintainer:
    'Everything a member can, plus manage labels, issue templates, intake keys, integrations, and chat.',
  member: 'Edit and triage any issue: status, priority, type, assignee, and labels.',
  reporter: 'Open issues, comment, and edit the title and description of issues they opened.',
  viewer: 'Read issues and comments.',
};
