import {
  CycleId,
  DueDate,
  Estimate,
  IssuePriority,
  IssueType,
  LabelId,
  MilestoneId,
  type IssuePriority as Priority,
  StatusId,
  TemplateId,
  type IssueType as Type,
  UserId,
} from '@tail/domain';

export type IssueUpdate = {
  version: number;
  title?: string;
  body?: string;
  status?: StatusId;
  priority?: Priority;
  type?: Type;
  assigneeId?: UserId | null;
  labelIds?: LabelId[];
  milestone?: MilestoneId | null;
  dueDate?: string | null;
  estimate?: number | null;
  cycle?: CycleId | null;
};

export type ParsedUpdate = { ok: true; update: IssueUpdate } | { ok: false; message: string };

type IssueFields = Omit<IssueUpdate, 'version'>;
type ParsedFields = { ok: true; fields: IssueFields } | { ok: false; message: string };

function text(form: FormData, name: string): string | undefined {
  const value = form.get(name);
  return typeof value === 'string' ? value : undefined;
}

/**
 * Reads an issue edit form. Only the fields present in the form are changed, so one action
 * serves the title editor, the description editor, and each sidebar picker.
 */
export function parseIssueUpdate(form: FormData): ParsedUpdate {
  const version = Number(text(form, 'version'));
  if (!Number.isInteger(version) || version < 1) {
    return { ok: false, message: 'The form is missing the issue version. Reload the page.' };
  }
  const parsed = readIssueFields(form);
  return parsed.ok ? { ok: true, update: { version, ...parsed.fields } } : parsed;
}

/** The issue fields a form holds; a field missing from the form is left out. */
function readIssueFields(form: FormData): ParsedFields {
  const update: IssueFields = {};
  const title = text(form, 'title');
  if (title !== undefined) update.title = title;
  const body = text(form, 'body');
  if (body !== undefined) update.body = body;
  const fields = [
    ['status', StatusId],
    ['priority', IssuePriority],
    ['type', IssueType],
  ] as const;
  for (const [name, schema] of fields) {
    const value = text(form, name);
    if (value === undefined) continue;
    const parsed = schema.safeParse(value);
    if (!parsed.success) return { ok: false, message: `Choose a ${name} from the list.` };
    Object.assign(update, { [name]: parsed.data });
  }
  const assignee = text(form, 'assigneeId');
  if (assignee !== undefined) {
    if (assignee === '') update.assigneeId = null;
    else {
      const parsed = UserId.safeParse(assignee);
      if (!parsed.success) return { ok: false, message: 'Choose an assignee from the list.' };
      update.assigneeId = parsed.data;
    }
  }
  const milestone = text(form, 'milestone');
  if (milestone !== undefined) {
    const parsed = MilestoneId.safeParse(milestone);
    if (milestone !== '' && !parsed.success) {
      return { ok: false, message: 'Choose a milestone from the list.' };
    }
    update.milestone = parsed.success ? parsed.data : null;
  }
  const cycle = text(form, 'cycle');
  if (cycle !== undefined) {
    const parsed = CycleId.safeParse(cycle);
    if (cycle !== '' && !parsed.success)
      return { ok: false, message: 'Choose a cycle from the list.' };
    update.cycle = parsed.success ? parsed.data : null;
  }
  const dueDate = text(form, 'dueDate')?.trim();
  if (dueDate !== undefined) {
    if (dueDate !== '' && !DueDate.safeParse(dueDate).success) {
      return { ok: false, message: 'Enter the due date as a date, like 2026-12-01.' };
    }
    update.dueDate = dueDate || null;
  }
  const estimate = text(form, 'estimate')?.trim();
  if (estimate !== undefined) {
    const parsed = Estimate.safeParse(Number(estimate));
    if (estimate !== '' && !parsed.success) {
      return { ok: false, message: 'Enter the estimate as a whole number of points, 0 to 1000.' };
    }
    update.estimate = estimate === '' ? null : (parsed.data ?? null);
  }
  if (form.has('labels')) {
    const ids = form.getAll('labelIds').map((v) => LabelId.safeParse(v));
    if (ids.some((r) => !r.success)) return { ok: false, message: 'Choose labels from the list.' };
    update.labelIds = ids.flatMap((r) => (r.success ? [r.data] : []));
  }
  return { ok: true, fields: update };
}

export type NewIssue = Pick<IssueFields, 'type' | 'priority' | 'status' | 'labelIds'> & {
  title: string;
  body: string;
  templateId?: TemplateId;
};

/**
 * Reads the new issue form. Type, priority, status, and labels are there only for people who
 * may triage; the service fills what is missing from the chosen template.
 */
export function parseNewIssue(
  form: FormData,
): { ok: true; issue: NewIssue } | { ok: false; message: string } {
  const parsed = readIssueFields(form);
  if (!parsed.ok) return parsed;
  const { type, priority, status, labelIds } = parsed.fields;
  const issue: NewIssue = {
    title: text(form, 'title') ?? '',
    body: text(form, 'body') ?? '',
    ...(type && { type }),
    ...(priority && { priority }),
    ...(status && { status }),
    ...(labelIds && { labelIds }),
  };
  const template = text(form, 'templateId');
  if (template) {
    const id = TemplateId.safeParse(template);
    if (!id.success) return { ok: false, message: 'Choose a template from the list.' };
    issue.templateId = id.data;
  }
  return { ok: true, issue };
}

/**
 * The repositories a new issue form chose, or undefined when it showed no repository picker,
 * so the project's default repositories apply.
 */
export function parseRepositoryChoice(form: FormData): string[] | undefined {
  if (form.get('repositoriesChosen') === null) return undefined;
  return form.getAll('repositories').filter((value) => typeof value === 'string');
}
