import {
  CommentId,
  DueDate,
  Estimate,
  InboxReason,
  IntegrationId,
  IssueId,
  IssuePriority,
  IssueType,
  LabelId,
  MilestoneId,
  MilestoneState,
  MyIssueView,
  NotificationId,
  ProjectId,
  ProjectKey,
  ProjectRole,
  PullRequestState,
  Source,
  StatusCategory,
  StatusId,
  SyncState,
  TemplateId,
  UserId,
} from '@tail/domain';
import {
  CreateCommentInput,
  CreateIssueInput,
  CreateMilestoneInput,
  MarkInboxReadInput,
  MilestoneInput,
  RepositoryRef,
  RepositoryRefs,
  UpdateIssueInput,
  UpdateMilestoneInput,
} from '@tail/server';
import { z } from 'zod';
import 'zod-openapi';
import { CycleField, CycleQuery, CycleRef } from './cycle-schemas.ts';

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

const StatusFields = {
  id: StatusId,
  name: z.string().meta({ example: 'In progress' }),
  category: StatusCategory.meta({
    description:
      'What the status means to Tail. `completed` and `canceled` are closed; the rest are open.',
  }),
  color: z.string().meta({ example: '#6e56cf' }),
};

export const IssueStatusRef = z.object(StatusFields).meta({ id: 'IssueStatus' });

export const Status = z
  .object({
    ...StatusFields,
    position: z.number().int().meta({ description: 'Order within its category, from 0.' }),
  })
  .meta({ id: 'Status', description: 'One of a project’s workflow statuses.' });

const DueDateField = DueDate.meta({ description: 'A calendar date.', example: '2026-12-01' });

const MilestoneRef = z
  .object({
    id: MilestoneId,
    title: z.string().meta({ example: 'v1.0' }),
    state: MilestoneState,
    dueDate: DueDateField.nullable(),
  })
  .meta({ id: 'MilestoneRef' });

export const Milestone = z
  .object({
    id: MilestoneId,
    projectId: ProjectId,
    title: z.string().meta({ example: 'v1.0' }),
    description: z.string().meta({ description: 'Markdown.' }),
    dueDate: DueDateField.nullable(),
    state: MilestoneState,
    createdAt: Timestamp,
    updatedAt: Timestamp,
    progress: z
      .object({
        total: z.number().int().meta({ description: 'Issues in the milestone.' }),
        closed: z.number().int().meta({ description: 'Those in a closed status.' }),
        points: z
          .object({ total: z.number().int(), closed: z.number().int() })
          .nullable()
          .meta({ description: 'Estimate totals; null when no issue has an estimate.' }),
      })
      .meta({ description: 'Issues and estimate points closed, out of the total.' }),
  })
  .meta({ id: 'Milestone' });
const IssueLink = z
  .object({ id: IssueId, key: z.string().meta({ example: 'TAIL-3' }), title: z.string() })
  .meta({ id: 'IssueLink' });

export const Issue = z
  .object({
    id: IssueId,
    projectId: ProjectId,
    key: z.string().meta({ example: 'TAIL-12' }),
    number: z.number().int(),
    title: z.string(),
    body: z.string().meta({ description: 'Markdown.' }),
    status: IssueStatusRef,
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
    milestone: MilestoneRef.nullable(),
    dueDate: DueDateField.nullable(),
    estimate: Estimate.nullable().meta({ description: 'Points.' }),
    parent: IssueLink.nullable().meta({ description: 'The parent issue, in the same project.' }),
    subIssues: z
      .object({ closed: z.number().int(), total: z.number().int() })
      .meta({ description: 'How many direct sub-issues it has, and how many are closed.' }),
    blocked: z.boolean().meta({ description: 'Whether an open issue blocks it.' }),
    cycle: CycleRef.nullable(),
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
    externalAssignees: z.array(z.string()).meta({
      description: "The provider issue's assignees other than the Tail assignee, read-only.",
    }),
  })
  .meta({
    id: 'ExternalLink',
    description:
      'A GitHub or GitLab issue this issue syncs with, or a pull or merge request linked to it.',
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
    description:
      'Pass as `cursor` to get the next page; null on the last page. With `sort=due` it is an offset.',
  }),
});
export const MyIssuePage = z.object({
  issues: z.array(Issue),
  nextCursor: z.string().nullable().meta({
    description: 'Pass as `cursor` to get the next page; null on the last page.',
  }),
});
export const CommentList = z.object({ comments: z.array(Comment) });
export const LabelList = z.object({
  labels: z.array(Label.extend({ description: z.string() }).meta({ id: 'LabelWithDescription' })),
});
export const StatusList = z.object({
  statuses: z.array(Status).meta({ description: 'In board order: by category, then position.' }),
});
export const MemberList = z.object({ members: z.array(Member) });
export const AttachmentList = z.object({ attachments: z.array(Attachment) });
export const Template = z
  .object({
    id: TemplateId,
    name: z.string(),
    description: z.string(),
    titlePrefix: z.string().meta({
      description: 'Shown at the start of the title in the new issue form, like `[Bug] `.',
    }),
    body: z.string().meta({ description: 'Markdown a new issue starts with.' }),
    type: IssueType.nullable(),
    priority: IssuePriority.nullable(),
    labelIds: z.array(LabelId),
    statusId: StatusId.nullable().meta({ description: 'Null starts issues in triage.' }),
    position: z.number().int(),
    archived: z.boolean(),
  })
  .meta({
    id: 'Template',
    description: 'Defaults for a new issue. Null leaves the project default.',
  });
export const TemplateList = z.object({
  templates: z.array(Template).meta({ description: 'In the order the project set.' }),
});
export const MilestoneList = z.object({
  milestones: z.array(Milestone).meta({ description: 'Open first, then by due date and title.' }),
});

export const Notification = z
  .object({
    id: NotificationId,
    reason: InboxReason.meta({ description: 'Why you got it.' }),
    readAt: Timestamp.nullable(),
    createdAt: Timestamp,
    actor: z.string().meta({ description: 'Who made the change, as a display name.' }),
    summary: z.string().meta({
      description: 'What happened, as a phrase after the actor’s name.',
      example: 'assigned it to you',
    }),
    issue: z.object({
      id: IssueId,
      key: z.string().meta({ example: 'TAIL-12' }),
      number: z.number().int(),
      title: z.string(),
      projectKey: z.string(),
      projectName: z.string(),
    }),
  })
  .meta({ id: 'Notification', description: 'One inbox entry: an issue event that concerns you.' });

export const NotificationPage = z.object({
  notifications: z.array(Notification),
  nextCursor: NotificationId.nullable().meta({
    description: 'Pass as `cursor` to get the next page; null on the last page.',
  }),
});

export const MarkNotificationsReadBody = MarkInboxReadInput.meta({
  id: 'MarkNotificationsRead',
  description: 'Send exactly one of `ids`, `issueId`, or `all: true`.',
});
export const MarkedRead = z.object({
  updated: z.number().int().meta({ description: 'How many unread entries are now read.' }),
});

const MilestoneField = MilestoneInput.nullable()
  .optional()
  .meta({ description: 'A milestone title or id; null removes it.', example: 'v1.0' });

export const CreateIssueBody = CreateIssueInput.omit({ reporterEmail: true })
  .extend({
    milestone: MilestoneField,
    cycle: CycleField,
    repositories: RepositoryRefs.optional().meta({
      description:
        'The connected repositories to open the issue in, as paths like `acme/app` or integration ids. `[]` keeps it in Tail only. Omit it to use the repositories selected by default.',
    }),
    templateId: TemplateId.optional().meta({
      description:
        'A template of the project. Its body, type, priority, labels, and status fill the fields you leave out; the title is used as sent.',
    }),
  })
  .meta({
    id: 'CreateIssue',
    description:
      'Status, priority, assignee, labels, milestone, due date, and estimate need the triage permission; a cycle needs the edit permission.',
  });
export const UpdateIssueBody = UpdateIssueInput.extend({
  milestone: MilestoneField,
  cycle: CycleField,
}).meta({
  id: 'UpdateIssue',
  description: 'Send the `version` you read. A stale version answers 409 and changes nothing.',
});
export const CreateMilestoneBody = CreateMilestoneInput.meta({ id: 'CreateMilestone' });
export const UpdateMilestoneBody = UpdateMilestoneInput.meta({
  id: 'UpdateMilestone',
  description: 'Send only the fields to change. A `dueDate` of null removes it.',
});
export const CreateCommentBody = CreateCommentInput.omit({ externalAuthor: true }).meta({
  id: 'CreateComment',
});

export const KeyParam = z.object({ key: z.string().meta({ example: 'TAIL' }) });
export const UploadQuery = z.object({
  filename: z.string().min(1).max(200).meta({ example: 'screenshot.png' }),
});
export const IssueKeyParam = z.object({ key: z.string().meta({ example: 'TAIL-12' }) });
export const MilestoneIdParam = z.object({ id: MilestoneId });
export const TemplateIdParam = z.object({ id: TemplateId });
export const ListTemplatesQuery = z.object({
  archived: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
    .meta({ description: '`true` includes archived templates.' }),
});
export const ListMilestonesQuery = z.object({
  state: MilestoneState.optional().meta({ description: '`open` or `closed`; both when omitted.' }),
});

function list<T extends z.ZodType<unknown, string>>(item: T) {
  return z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').map((part) => part.trim()) : undefined))
    .pipe(z.array(item).optional());
}

const Flag = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true');

/** `true` or `false`; left out means either. */
const Choice = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === 'true'));

export const ListProjectsQuery = z.object({ includeArchived: Flag });

export const ListIssuesQuery = z.object({
  status: list(z.string().trim().min(1).max(64)).meta({
    description: 'Comma-separated status ids or names.',
  }),
  category: list(StatusCategory).meta({ description: 'Comma-separated status categories.' }),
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
  milestone: MilestoneInput.optional()
    .transform((value) => (value === 'none' ? null : value))
    .meta({ description: 'A milestone title or id, or `none` for issues without a milestone.' }),
  cycle: CycleQuery,
  due: z.enum(['overdue', 'soon', 'set', 'none']).optional().meta({
    description:
      '`overdue`: open and past the due date. `soon`: open and due today or in the next three days. `set` and `none`: has a due date or not.',
  }),
  today: DueDate.optional().meta({
    description:
      'Your calendar date, for `overdue`, `soon`, and `cycle=current`. Defaults to today in UTC.',
    example: '2026-11-29',
  }),
  sort: z.enum(['number', 'due']).optional().meta({
    description:
      '`number` (the default) is newest first; `due` is soonest due date first, undated last.',
  }),
  hasParent: Choice.meta({ description: '`true` lists only sub-issues, `false` only top-level.' }),
  epic: Choice.meta({ description: '`true` lists only issues with sub-issues, `false` the rest.' }),
  blocked: Choice.meta({
    description: '`true` lists only issues an open issue blocks, `false` the rest.',
  }),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.coerce.number().int().positive().optional(),
});

export const ListNotificationsQuery = z.object({
  unread: Flag.meta({ description: '`true` lists only unread entries.' }),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: NotificationId.optional(),
});

export const MyIssuesQuery = z.object({
  view: MyIssueView.optional().meta({
    description:
      '`assigned` (the default), `reported`, `subscribed` (watched or mentioned), or `recent` (any of these, plus issues you commented on).',
  }),
  state: SyncState.optional().meta({ description: '`open` or `closed`.' }),
  priority: list(IssuePriority).meta({ description: 'Comma-separated priorities.' }),
  type: list(IssueType).meta({ description: 'Comma-separated types.' }),
  label: z.string().trim().min(1).optional().meta({ description: 'A label name.' }),
  q: z.string().trim().min(1).max(200).optional().meta({ description: 'Text in title or body.' }),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().max(80).optional(),
});

/** Query parameters as one object, with repeated parameters joined by commas. */
export function queryObject(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of new Set(url.searchParams.keys())) {
    out[name] = url.searchParams.getAll(name).join(',');
  }
  return out;
}
