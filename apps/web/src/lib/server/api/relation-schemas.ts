import { IssueId, ProjectId, RelationSide } from '@tail/domain';
import { z } from 'zod';
import 'zod-openapi';
import { ExternalLink, Issue, IssueStatusRef } from './schemas.ts';

export const RelatedIssue = z
  .object({
    id: IssueId,
    projectId: ProjectId,
    key: z.string().meta({ example: 'OPS-4' }),
    title: z.string(),
    status: IssueStatusRef,
    estimate: z.number().int().nullable().meta({ description: 'Points.' }),
  })
  .meta({ id: 'RelatedIssue' });

export const Relations = z
  .object({
    related: z.object({
      blocks: z.array(RelatedIssue),
      blocked_by: z.array(RelatedIssue),
      duplicate_of: z.array(RelatedIssue),
      duplicated_by: z.array(RelatedIssue),
    }),
    hiddenRelated: z.number().int().meta({
      description: 'Related issues in projects you can’t read, which are left out.',
    }),
  })
  .meta({ id: 'Relations' });

export const SetParentBody = z
  .object({
    parent: z.string().nullable().meta({
      description: 'The parent’s key, in the same project, or null to make it a top-level issue.',
      example: 'TAIL-3',
    }),
  })
  .meta({ id: 'SetParent' });

export const AddRelationBody = z
  .object({
    side: RelationSide.meta({
      description:
        'How the other issue relates to this one: this issue `blocks` it, is `blocked_by` it, is a `duplicate_of` it, or is `duplicated_by` it.',
    }),
    issue: z.string().meta({ description: 'The other issue’s key.', example: 'OPS-4' }),
  })
  .meta({ id: 'AddRelation' });

export const RelationParams = z.object({
  key: z.string().meta({ example: 'TAIL-12' }),
  side: RelationSide,
  other: z.string().meta({ example: 'OPS-4' }),
});

export const IssueDetail = Issue.extend({
  links: z.array(ExternalLink),
  children: z.array(RelatedIssue).meta({ description: 'Its direct sub-issues.' }),
  ...Relations.shape,
}).meta({ id: 'IssueDetail' });
