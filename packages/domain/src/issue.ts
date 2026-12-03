import { z } from 'zod';

export const ISSUE_PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
export const IssuePriority = z.enum(ISSUE_PRIORITIES);
export type IssuePriority = z.infer<typeof IssuePriority>;

export const ISSUE_TYPES = ['bug', 'feature', 'task', 'feedback'] as const;
export const IssueType = z.enum(ISSUE_TYPES);
export type IssueType = z.infer<typeof IssueType>;

export const TYPE_LABELS: Record<IssueType, string> = {
  bug: 'Bug',
  feature: 'Feature',
  task: 'Task',
  feedback: 'Feedback',
};

export const SOURCES = [
  'web',
  'api',
  'mcp',
  'slack',
  'discord',
  'intake',
  'github',
  'gitlab',
] as const;
export const Source = z.enum(SOURCES);
export type Source = z.infer<typeof Source>;

export const ProjectKey = z
  .string()
  .regex(/^[A-Z]{2,10}$/, 'A project key is 2 to 10 uppercase letters, like TAIL.')
  .brand('ProjectKey');
export type ProjectKey = z.infer<typeof ProjectKey>;

export type IssueKey = { projectKey: ProjectKey; number: number };

export function parseIssueKey(text: string): IssueKey | null {
  const match = /^([A-Z]{2,10})-([1-9][0-9]{0,9})$/.exec(text);
  if (!match?.[1] || !match[2]) return null;
  const projectKey = ProjectKey.safeParse(match[1]);
  const number = Number(match[2]);
  if (!projectKey.success || !Number.isSafeInteger(number)) return null;
  return { projectKey: projectKey.data, number };
}

export function formatIssueKey(key: IssueKey): string {
  return `${key.projectKey}-${key.number}`;
}

/** The issue's page in the web app, relative to ORIGIN. */
export function issuePath(key: IssueKey): string {
  return `/projects/${key.projectKey}/issues/${key.number}`;
}

/** Who opened an issue on GitHub or GitLab: their username and profile page. */
export const ExternalAuthor = z.object({
  name: z.string().trim().min(1).max(200),
  url: z.url({ protocol: /^https?$/ }).nullable(),
});
export type ExternalAuthor = z.infer<typeof ExternalAuthor>;

export const IntakeMetaValue = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);
export type IntakeMetaValue = z.infer<typeof IntakeMetaValue>;

/** The `meta` a feedback form sends with a submission: up to 20 named values. */
export const IntakeMeta = z
  .record(z.string().trim().min(1).max(64), IntakeMetaValue)
  .refine((meta) => Object.keys(meta).length <= 20, 'meta may have at most 20 fields');
export type IntakeMeta = z.infer<typeof IntakeMeta>;

/** One `meta` field as an issue stores it. Issues keep a list, because jsonb objects reorder keys. */
export const IntakeMetaEntry = z.object({ name: z.string(), value: IntakeMetaValue });
export type IntakeMetaEntry = z.infer<typeof IntakeMetaEntry>;

/** The form's `meta` as a list, in the order the form sent it. */
export function intakeMetaEntries(meta: IntakeMeta): IntakeMetaEntry[] {
  return Object.entries(meta).map(([name, value]) => ({ name, value }));
}

export const ISSUE_EVENT_KINDS = [
  'issue.created',
  'issue.updated',
  'issue.related',
  'comment.created',
  'comment.edited',
  'comment.deleted',
  'sync.conflict',
  'sync.unlinked',
  'sync.transferred',
] as const;
export type IssueEventKind = (typeof ISSUE_EVENT_KINDS)[number];
