import { z } from 'zod';
import type { LabelId, StatusId, TemplateId } from './ids.ts';
import type { IssuePriority, IssueType } from './issue.ts';

export const TemplateName = z.string().trim().min(1).max(80);
export const TemplateDescription = z.string().trim().max(200);
export const TitlePrefix = z.string().max(40);
export const TemplateBody = z.string().max(65536);

/** What a template fills in on a new issue. A null default leaves the project's own default. */
export type TemplateDefaults = {
  body: string;
  type: IssueType | null;
  priority: IssuePriority | null;
  labelIds: readonly LabelId[];
  statusId: StatusId | null;
};

export type IssueTemplate = TemplateDefaults & {
  id: TemplateId;
  name: string;
  description: string;
  titlePrefix: string;
  position: number;
  archived: boolean;
};

type NewIssueFields = {
  title?: string;
  body?: string | undefined;
  type?: IssueType | undefined;
  priority?: IssuePriority | undefined;
  labelIds?: readonly LabelId[] | undefined;
  status?: string | undefined;
};

type Filled = {
  body: string;
  type?: IssueType;
  priority?: IssuePriority;
  labelIds?: LabelId[];
  status?: string;
};

/**
 * Fills the fields a new issue leaves out from the template. A field the caller gave wins, an
 * empty label list included. The title is never changed: a form shows the prefix to edit, and an
 * API caller writes the title it wants.
 */
export function applyTemplate<T extends NewIssueFields>(
  template: TemplateDefaults,
  input: T,
): T & Filled {
  const labelIds = input.labelIds ?? (template.labelIds.length > 0 ? template.labelIds : undefined);
  return {
    ...input,
    body: input.body ?? template.body,
    ...(input.type === undefined && template.type !== null && { type: template.type }),
    ...(input.priority === undefined &&
      template.priority !== null && { priority: template.priority }),
    ...(labelIds !== undefined && { labelIds: [...labelIds] }),
    ...(input.status === undefined && template.statusId !== null && { status: template.statusId }),
  };
}
