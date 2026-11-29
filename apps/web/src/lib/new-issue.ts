import type { IssuePriority, IssueTemplate, IssueType, ProjectStatus } from '@tail/domain';

/** What the new issue form starts with: blank, or filled from a template. */
export type IssueDraft = {
  templateId: string;
  title: string;
  body: string;
  type: IssueType;
  priority: IssuePriority;
  statusId: string;
  labelIds: string[];
};

/** The form's starting values; fields the template leaves unset take the project defaults. */
export function draftFor(
  template: IssueTemplate | null,
  statuses: readonly Pick<ProjectStatus, 'id' | 'category'>[],
): IssueDraft {
  const triage = statuses.find((s) => s.category === 'triage')?.id ?? '';
  return {
    templateId: template?.id ?? '',
    title: template?.titlePrefix ?? '',
    body: template?.body ?? '',
    type: template?.type ?? 'task',
    priority: template?.priority ?? 'none',
    statusId: template?.statusId ?? triage,
    labelIds: [...(template?.labelIds ?? [])],
  };
}

/** The template a template choice names, or null for a blank issue or an id that isn't there. */
export function templateById<T extends { id: string }>(
  templates: readonly T[],
  id: string,
): T | null {
  return templates.find((t) => t.id === id) ?? null;
}
