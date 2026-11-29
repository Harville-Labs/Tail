import { TemplateBody, TemplateDescription, TemplateName, TitlePrefix } from '@tail/domain';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

/** A template file as read from a repository. */
export type TemplateFile = { path: string; text: string };

/** A repository template turned into Tail's fields, with its labels still named. */
export type RepositoryTemplate = {
  path: string;
  kind: 'markdown' | 'form';
  name: string;
  description: string;
  titlePrefix: string;
  body: string;
  labels: string[];
};

export type TemplateFileResult =
  | { ok: true; template: RepositoryTemplate }
  | { ok: false; path: string; message: string };

const Labels = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) =>
    (typeof value === 'string' ? value.split(',') : (value ?? []))
      .map((name) => name.trim())
      .filter((name) => name.length > 0),
  );

const FrontMatter = z.object({
  name: TemplateName.optional(),
  about: TemplateDescription.optional(),
  title: TitlePrefix.optional(),
  labels: Labels,
});

const Attributes = z.record(z.string(), z.unknown());

const FormElement = z.object({
  type: z.string(),
  attributes: Attributes.optional(),
});

const IssueForm = z.object({
  name: TemplateName,
  description: TemplateDescription.optional(),
  title: TitlePrefix.optional(),
  labels: Labels,
  body: z.array(FormElement).min(1),
});

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function fileName(path: string): string {
  return (path.split('/').pop() ?? path).replace(/\.(md|ya?ml)$/i, '');
}

function problem(path: string, error: unknown): TemplateFileResult {
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    return { ok: false, path, message: `${where}${issue?.message ?? 'not a valid template'}` };
  }
  const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
  return { ok: false, path, message: `The YAML could not be read: ${message}` };
}

const FENCE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * Reads a Markdown issue template. GitHub's carry YAML front matter with `name`, `about`,
 * `title`, and `labels`; GitLab's are plain Markdown named by their file.
 */
export function parseMarkdownTemplate(file: TemplateFile): TemplateFileResult {
  try {
    const fenced = FENCE.exec(file.text);
    if (!fenced && /^---[ \t]*\r?\n/.test(file.text)) {
      return { ok: false, path: file.path, message: 'The front matter has no closing ---.' };
    }
    const raw = fenced ? (parseYaml(fenced[1] ?? '') ?? {}) : {};
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, path: file.path, message: 'The front matter is not a set of keys.' };
    }
    const meta = FrontMatter.parse(raw);
    const body = TemplateBody.parse(fenced ? file.text.slice(fenced[0].length) : file.text);
    return {
      ok: true,
      template: {
        path: file.path,
        kind: 'markdown',
        name: meta.name ?? TemplateName.parse(fileName(file.path)),
        description: meta.about ?? '',
        titlePrefix: meta.title ?? '',
        body: body.replace(/^\s*\n/, ''),
        labels: meta.labels,
      },
    };
  } catch (error) {
    return problem(file.path, error);
  }
}

function fieldMarkdown(element: z.infer<typeof FormElement>): string | null {
  const attributes = element.attributes ?? {};
  if (element.type === 'markdown') return text(attributes.value) || null;
  const label = text(attributes.label);
  if (!label) return null;
  const parts = [`### ${label}`];
  const description = text(attributes.description);
  if (description) parts.push(description);
  if (element.type === 'textarea' && text(attributes.value)) parts.push(text(attributes.value));
  const options = Array.isArray(attributes.options) ? attributes.options : [];
  if (element.type === 'dropdown') {
    const choices = options.map(text).filter(Boolean);
    if (choices.length > 0) parts.push(choices.map((choice) => `- ${choice}`).join('\n'));
  }
  if (element.type === 'checkboxes') {
    const boxes = options
      .map((option) => text((option as { label?: unknown } | null)?.label))
      .filter(Boolean);
    if (boxes.length > 0) parts.push(boxes.map((box) => `- [ ] ${box}`).join('\n'));
  }
  return parts.join('\n\n');
}

/**
 * Turns a GitHub issue form into a Markdown template. Tail has no form fields, so each field
 * becomes a heading with its description, dropdown choices as a list, and checkboxes as a task
 * list. Markdown blocks are kept as written.
 */
export function issueFormToMarkdown(file: TemplateFile): TemplateFileResult {
  try {
    const form = IssueForm.parse(parseYaml(file.text));
    const body = form.body.map(fieldMarkdown).filter((part) => part !== null);
    return {
      ok: true,
      template: {
        path: file.path,
        kind: 'form',
        name: form.name,
        description: form.description ?? '',
        titlePrefix: form.title ?? '',
        body: TemplateBody.parse(body.length > 0 ? `${body.join('\n\n')}\n` : ''),
        labels: form.labels,
      },
    };
  } catch (error) {
    return problem(file.path, error);
  }
}

export function parseTemplateFile(file: TemplateFile): TemplateFileResult {
  return /\.ya?ml$/i.test(file.path) ? issueFormToMarkdown(file) : parseMarkdownTemplate(file);
}
