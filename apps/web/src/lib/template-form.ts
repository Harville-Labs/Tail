import { IssuePriority, IssueType, LabelId } from '@tail/domain';

export type TemplateFields = {
  name: string;
  description: string;
  titlePrefix: string;
  body: string;
  type: IssueType | null;
  priority: IssuePriority | null;
  labelIds: LabelId[];
  status: string | null;
};

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

/**
 * Reads the template editor. An empty type, priority, or status means the template leaves it to
 * the project default.
 */
export function parseTemplateForm(
  form: FormData,
): { ok: true; fields: TemplateFields } | { ok: false; message: string } {
  const type = text(form, 'type');
  const priority = text(form, 'priority');
  const parsedType = type ? IssueType.safeParse(type) : null;
  const parsedPriority = priority ? IssuePriority.safeParse(priority) : null;
  if (parsedType?.success === false) return { ok: false, message: 'Choose a type from the list.' };
  if (parsedPriority?.success === false) {
    return { ok: false, message: 'Choose a priority from the list.' };
  }
  const ids = form.getAll('labelIds').map((v) => LabelId.safeParse(v));
  if (ids.some((r) => !r.success)) return { ok: false, message: 'Choose labels from the list.' };
  return {
    ok: true,
    fields: {
      name: text(form, 'name'),
      description: text(form, 'description'),
      titlePrefix: text(form, 'titlePrefix'),
      body: text(form, 'body'),
      type: parsedType?.data ?? null,
      priority: parsedPriority?.data ?? null,
      labelIds: ids.flatMap((r) => (r.success ? [r.data] : [])),
      status: text(form, 'status') || null,
    },
  };
}
