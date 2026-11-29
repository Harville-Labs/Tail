import {
  DUE_FILTERS,
  EMPTY_FILTERS,
  filtersToSearch,
  ISSUE_STATES,
  type IssueFilters,
  IssuePriority,
  IssueType,
  type ProjectId,
  parseFilters,
  SHAPES,
  SORTS,
} from '@tail/domain';
import { InvalidInputError } from '@tail/server';
import { z } from 'zod';
import { assigneeId, statusByName, type ToolContext } from './lookup.ts';
import { assignee, labelName, statusName } from './tool-kit.ts';

/** The filters of a project's list and board pages and of saved views, named the way people name things. */
export const issueFilter = z
  .strictObject({
    text: z.string().min(1).max(200).optional().describe('Matches the title or description.'),
    state: z.enum(ISSUE_STATES).optional().describe('open (the default), closed, or all.'),
    status: z.array(statusName).max(50).optional().describe('Any of these statuses.'),
    priority: z.array(IssuePriority).optional().describe('Any of these priorities.'),
    type: z.array(IssueType).optional().describe('Any of these types.'),
    assignee: assignee.optional(),
    label: labelName.optional().describe('Has this label.'),
    milestone: z.string().min(1).max(255).optional().describe('A milestone title, or "none".'),
    cycle: z
      .union([z.enum(['current', 'none']), z.number().int().positive()])
      .optional()
      .describe('"current", "none", or a cycle number.'),
    due: z.enum(DUE_FILTERS).optional().describe('overdue, soon, set, or none.'),
    is: z
      .array(z.enum(SHAPES))
      .optional()
      .describe('Issues that are all of these: sub-issue, epic, blocked.'),
    sort: z.enum(SORTS).optional().describe('number (newest first, the default) or due.'),
  })
  .describe('Filters, combined with AND. Leave one out to not filter by it.');
export type IssueFilterArgs = z.infer<typeof issueFilter>;

/** The page query string for these filters, with status and assignee names turned into ids. */
export async function filterQuery(
  ctx: ToolContext,
  project: { id: ProjectId; key: string } | null,
  args: IssueFilterArgs,
): Promise<string> {
  if (!project && (args.status || args.assignee)) {
    throw new InvalidInputError('status and assignee filters need a project.');
  }
  const filters: IssueFilters = {
    ...EMPTY_FILTERS,
    state: args.state ?? 'open',
    status: project
      ? await Promise.all(
          (args.status ?? []).map(async (name) => (await statusByName(ctx, project, name)).id),
        )
      : [],
    priority: args.priority ?? [],
    type: args.type ?? [],
    assignee:
      project && args.assignee ? ((await assigneeId(ctx, project, args.assignee)) ?? 'none') : null,
    label: args.label ?? null,
    milestone: args.milestone ?? null,
    cycle: args.cycle ?? null,
    due: args.due ?? null,
    shape: args.is ?? [],
    q: args.text ?? '',
    sort: args.sort ?? 'number',
  };
  return filtersToSearch(filters).replace(/^\?/, '');
}

/** A stored query in the same terms `issueFilter` takes: status and assignee by name. */
export async function describeQuery(
  { services, actor }: ToolContext,
  projectId: ProjectId | null,
  query: string,
): Promise<IssueFilterArgs> {
  const f = parseFilters(new URLSearchParams(query));
  const [statuses, members] = projectId
    ? await Promise.all([
        services.statuses.list(actor, projectId),
        services.memberships.list(actor, projectId),
      ])
    : [[], []];
  const statusNames = new Map(statuses.map((s) => [s.id, s.name]));
  const memberNames = new Map<string, string>(members.map((m) => [m.userId, m.email]));
  const described: IssueFilterArgs = {
    ...(f.q && { text: f.q }),
    ...(f.state !== 'open' && { state: f.state }),
    ...(f.status.length > 0 && { status: f.status.map((id) => statusNames.get(id) ?? id) }),
    ...(f.priority.length > 0 && { priority: f.priority }),
    ...(f.type.length > 0 && { type: f.type }),
    ...(f.assignee && { assignee: memberNames.get(f.assignee) ?? f.assignee }),
    ...(f.label && { label: f.label }),
    ...(f.milestone && { milestone: f.milestone }),
    ...(f.cycle !== null && { cycle: f.cycle }),
    ...(f.due && { due: f.due }),
    ...(f.shape.length > 0 && { is: f.shape }),
    ...(f.sort !== 'number' && { sort: f.sort }),
  };
  return described;
}

export function filterText(args: IssueFilterArgs): string {
  const parts = Object.entries(args).map(
    ([name, value]) => `${name}=${Array.isArray(value) ? value.join(',') : value}`,
  );
  return parts.length > 0 ? parts.join(' ') : 'no filters';
}
