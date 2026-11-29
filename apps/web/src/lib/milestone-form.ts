import { MilestoneState } from '@tail/domain';

export type MilestoneFields = { title: string; description: string; dueDate: string };

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

/** The fields of a milestone form, as typed, to put back in the form after a failure. */
export function milestoneValues(form: FormData): MilestoneFields {
  return {
    title: text(form, 'title'),
    description: text(form, 'description'),
    dueDate: text(form, 'dueDate'),
  };
}

/** The service input for a milestone form; an empty due date means none. */
export function milestoneInput(values: MilestoneFields) {
  return { ...values, dueDate: values.dueDate.trim() || null };
}

/** The state a close or reopen button asks for, or null when the form sent neither. */
export function parseMilestoneState(form: FormData): MilestoneState | null {
  const parsed = MilestoneState.safeParse(text(form, 'state'));
  return parsed.success ? parsed.data : null;
}
