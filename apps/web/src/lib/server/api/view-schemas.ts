import {
  BULK_LIMIT,
  BULK_OUTCOMES,
  BulkActionId,
  BulkChanges,
  IssueId,
  ProjectId,
  SavedViewId,
  UserId,
  ViewName,
  ViewPage,
} from '@tail/domain';
import { z } from 'zod';
import 'zod-openapi';

export const SavedView = z
  .object({
    id: SavedViewId,
    projectId: ProjectId.nullable().meta({ description: 'Null for a My issues view.' }),
    page: ViewPage,
    name: z.string(),
    query: z.string().meta({
      description:
        'The page’s filter and sort query string. Parameters this version of Tail doesn’t know are kept and ignored.',
      example: 'priority=high,urgent&assignee=none',
    }),
    shared: z.boolean().meta({ description: 'Shown to every member of the project.' }),
    position: z.number().int(),
    owner: z.object({ id: UserId, name: z.string() }),
    canManage: z.boolean().meta({ description: 'Whether you may rename, update, or delete it.' }),
  })
  .meta({ id: 'SavedView' });

export const SavedViewList = z.object({ views: z.array(SavedView) }).meta({ id: 'SavedViewList' });

const Query = z.string().max(4000).meta({
  description: 'A filter query string, as in the page URL. Checked against the filters.',
  example: 'priority=urgent&type=bug',
});

export const ProjectViewsQuery = z.object({
  page: z.enum(['list', 'board']).default('list').meta({ description: 'Which page’s views.' }),
});

export const CreateProjectViewBody = z
  .strictObject({
    name: ViewName,
    page: z.enum(['list', 'board']).default('list'),
    query: Query.default(''),
    shared: z.boolean().default(false).meta({
      description: 'Share it with every member. Needs a role with `view.manage_shared`.',
    }),
  })
  .meta({ id: 'CreateProjectView' });

export const CreateMyViewBody = z
  .strictObject({ name: ViewName, query: Query.default('') })
  .meta({ id: 'CreateMyIssuesView' });

export const UpdateViewBody = z
  .strictObject({
    name: ViewName.optional(),
    query: Query.optional(),
    shared: z.boolean().optional(),
  })
  .meta({ id: 'UpdateView' });

export const ViewIdParam = z.object({ id: SavedViewId });
export const BulkActionIdParam = z.object({ id: BulkActionId });

export const BulkUpdateBody = z
  .strictObject({
    ids: z.array(IssueId).min(1).max(BULK_LIMIT).optional().meta({
      description: 'The issues to change. Give `ids` or `query`, not both.',
    }),
    query: z
      .string()
      .max(2000)
      .optional()
      .meta({
        description: `A filter query string; every matching issue changes. More than ${BULK_LIMIT} matches is refused.`,
        example: 'state=open&label=bug',
      }),
    changes: BulkChanges.meta({
      description:
        'The fields to set. `status`, labels, and `milestone` take an id or a name. Only these fields change, whatever the issue’s version.',
    }),
    dryRun: z.boolean().default(false).meta({
      description: 'Check everything and return what would change, without changing anything.',
    }),
  })
  .meta({ id: 'BulkUpdate' });

export const BulkResult = z
  .object({
    bulkActionId: BulkActionId.nullable().meta({
      description: 'Pass it to undo. Null on a dry run or when nothing changed.',
    }),
    dryRun: z.boolean(),
    message: z.string().meta({ example: 'Moved 23 issues to Done; 2 skipped: no permission' }),
    changed: z.number().int(),
    unchanged: z.number().int(),
    skipped: z.number().int(),
    results: z.array(
      z.object({
        issueId: IssueId,
        key: z.string().nullable(),
        outcome: z.enum(BULK_OUTCOMES),
        reason: z.string().optional(),
        diff: z.record(z.string(), z.unknown()).optional().meta({
          description: 'Each changed field’s old and new value.',
        }),
      }),
    ),
  })
  .meta({ id: 'BulkResult' });
