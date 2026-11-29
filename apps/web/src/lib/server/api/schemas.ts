import {
  CommentId,
  IntegrationId,
  IssueId,
  IssuePriority,
  IssueStatus,
  IssueType,
  LabelId,
  ProjectId,
  ProjectKey,
  ProjectRole,
  PullRequestState,
  Source,
  SyncState,
  UserId,
} from '@tail/domain';
import {
  CreateCommentInput,
  CreateIssueInput,
  RepositoryRef,
  RepositoryRefs,
  UpdateIssueInput,
} from '@tail/server';
import { z } from 'zod';
import 'zod-openapi';

const Timestamp = z.iso.datetime();

export const ErrorBody = z
  .object({
    error: z.object({
      code: z.enum([
        'bad_request',
        'unauthorized',
        'forbidden',
        'not_found',
        'conflict',
        'invalid',
        'payload_too_large',
        'unsupported_media_type',
        'rate_limited',
        'internal',
      ]),
      message: z.string(),
      issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    }),
  })
  .meta({ id: 'Error' });

export const Project = z
  .object({
    id: ProjectId,
    key: ProjectKey,
    name: z.string(),
    description: z.string(),
    role: ProjectRole.nullable().meta({
      description: 'Your role in the project. Instance admins act as owner.',
    }),
    createdAt: Timestamp,
    archivedAt: Timestamp.nullable(),
  })
  .meta({ id: 'Project' });

export const Label = z.object({ id: LabelId, name: z.string(), color: z.string() }).meta({
  id: 'Label',
});

const UserRef = z.object({ id: UserId, name: z.string() }).meta({ id: 'UserRef' });

export const Issue = z
  .object({
    id: IssueId,
    projectId: ProjectId,
    key: z.string().meta({ example: 'TAIL-12' }),
    number: z.number().int(),
    title: z.string(),
    body: z.string().meta({ description: 'Markdown.' }),
    status: IssueStatus,
    priority: IssuePriority,
    type: IssueType,
    assignee: UserRef.nullable(),
    reporter: UserRef.nullable(),
    reporterEmail: z.string().nullable().meta({
      description: 'Set for intake issues, and shown only to callers who may triage.',
    }),
    externalAuthor: z
      .object({ name: z.string(), url: z.string().nullable() })
      .nullable()
      .meta({ description: 'Who opened an imported issue on GitHub or GitLab.' }),
    source: Source,
    version: z.number().int().meta({ description: 'Send it back with an update.' }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    closedAt: Timestamp.nullable(),
    labels: z.array(Label),
  })
  .meta({ id: 'Issue' });

export const ExternalLink = z
  .object({
    provider: z.enum(['github', 'gitlab']),
    kind: z.enum(['issue', 'pull_request', 'merge_request']),
    state: PullRequestState.nullable().meta({ description: 'Set on pull and merge requests.' }),
    repo: z.string(),
    externalNumber: z.number().int().nullable(),
    externalUrl: z.string(),
    title: z.string().nullable().meta({ description: 'Set on pull and merge requests.' }),
    closesIssue: z.boolean().nullable().meta({
      description: 'Whether the pull or merge request closes this issue when merged.',
    }),
  })
  .meta({
    id: 'ExternalLink',
    description:
      'A GitHub or GitLab issue this issue syncs with, or a pull or merge request linked to it.',
  });

export const IssueDetail = Issue.extend({ links: z.array(ExternalLink) }).meta({
  id: 'IssueDetail',
});

export const IssueRepository = z
  .object({
    id: IntegrationId,
    provider: z.enum(['github', 'gitlab']),
    repo: z.string().meta({ example: 'acme/app' }),
    selectedByDefault: z.boolean().meta({
      description: 'Whether new issues go into this repository unless they name others.',
    }),
    state: z.enum(['linked', 'pending', 'available']).meta({
      description:
        '`linked`: the issue has a copy there. `pending`: sync is creating one. `available`: you can open it there.',
    }),
    externalUrl: z.string().nullable().meta({ description: 'Set when `linked`.' }),
  })
  .meta({ id: 'IssueRepository', description: 'A repository connected to the issue’s project.' });

export const IssueRepositoryList = z.object({ repositories: z.array(IssueRepository) });

export const AddRepositoryBody = z
  .object({
    repository: RepositoryRef.meta({
      description: 'The repository path, like `acme/app`, or the integration id.',
      example: 'acme/app',
    }),
  })
  .meta({ id: 'AddRepository' });

export const Comment = z
  .object({
    id: CommentId,
    issueId: IssueId,
    author: UserRef.nullable(),
    externalAuthor: z.string().nullable().meta({ description: 'Set on comments synced in.' }),
    body: z.string(),
    source: Source,
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .meta({ id: 'Comment' });

export const Attachment = z
  .object({
    id: z.uuid(),
    issueId: IssueId.nullable().meta({
      description: 'Null until a saved body or comment links to it.',
    }),
    commentId: CommentId.nullable(),
    filename: z.string(),
    contentType: z.string().meta({ description: 'Decided from the file’s bytes, not its name.' }),
    kind: z.enum(['image', 'video', 'file']),
    sizeBytes: z.number().int(),
    url: z.string().meta({
      description:
        'Path on this server. Fetch it with the same token; images and video serve inline, other files as downloads.',
      example: '/attachments/0193a0d2-0000-7000-8000-00000000000a/screenshot.png',
    }),
    markdown: z.string().meta({ description: 'Paste into a body or comment to attach the file.' }),
    createdAt: Timestamp,
  })
  .meta({ id: 'Attachment' });

export const Member = z
  .object({ userId: UserId, name: z.string(), email: z.string(), role: ProjectRole })
  .meta({ id: 'Member' });

export const ProjectList = z.object({ projects: z.array(Project) });
export const IssuePage = z.object({
  issues: z.array(Issue),
  nextCursor: z.number().int().nullable().meta({
    description: 'Pass as `cursor` to get the next page; null on the last page.',
  }),
});
export const CommentList = z.object({ comments: z.array(Comment) });
export const LabelList = z.object({ labels: z.array(Label) });
export const MemberList = z.object({ members: z.array(Member) });
export const AttachmentList = z.object({ attachments: z.array(Attachment) });

export const CreateIssueBody = CreateIssueInput.omit({ reporterEmail: true })
  .extend({
    repositories: RepositoryRefs.optional().meta({
      description:
        'The connected repositories to open the issue in, as paths like `acme/app` or integration ids. `[]` keeps it in Tail only. Omit it to use the repositories selected by default.',
    }),
  })
  .meta({
    id: 'CreateIssue',
    description: 'Status, priority, assignee, and labels need the triage permission.',
  });
export const UpdateIssueBody = UpdateIssueInput.meta({
  id: 'UpdateIssue',
  description: 'Send the `version` you read. A stale version answers 409 and changes nothing.',
});
export const CreateCommentBody = CreateCommentInput.omit({ externalAuthor: true }).meta({
  id: 'CreateComment',
});

export const KeyParam = z.object({ key: z.string().meta({ example: 'TAIL' }) });
export const UploadQuery = z.object({
  filename: z.string().min(1).max(200).meta({ example: 'screenshot.png' }),
});
export const IssueKeyParam = z.object({ key: z.string().meta({ example: 'TAIL-12' }) });

function list<T extends z.ZodType<unknown, string>>(item: T) {
  return z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').map((part) => part.trim()) : undefined))
    .pipe(z.array(item).optional());
}

export const ListProjectsQuery = z.object({
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

export const ListIssuesQuery = z.object({
  status: list(IssueStatus).meta({ description: 'Comma-separated statuses.' }),
  state: SyncState.optional().meta({ description: '`open` or `closed`.' }),
  priority: list(IssuePriority).meta({ description: 'Comma-separated priorities.' }),
  type: list(IssueType).meta({ description: 'Comma-separated types.' }),
  assignee: z
    .union([z.literal('none'), UserId])
    .optional()
    .transform((value) => (value === 'none' ? null : value))
    .meta({ description: 'A user id, or `none` for unassigned issues.' }),
  label: z.string().trim().min(1).optional().meta({ description: 'A label name.' }),
  q: z.string().trim().min(1).max(200).optional().meta({ description: 'Text in title or body.' }),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.coerce.number().int().positive().optional(),
});

/** Query parameters as one object, with repeated parameters joined by commas. */
export function queryObject(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of new Set(url.searchParams.keys())) {
    out[name] = url.searchParams.getAll(name).join(',');
  }
  return out;
}
