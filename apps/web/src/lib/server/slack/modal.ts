import { ISSUE_TYPES, IssueType, ProjectId, TYPE_LABELS } from '@tail/domain';
import type { SlackView } from '@tail/server';
import { z } from 'zod';

export const MODAL_ID = 'tail_create_issue';

const TITLE_MAX = 256;
const BODY_MAX = 3000;
const OPTION_TEXT_MAX = 75;
const MAX_OPTIONS = 100;

export type ModalProject = { id: ProjectId; key: string; name: string };

/** Round-trips through Slack in `private_metadata`, which Slack signs on the way back. */
export const ModalContext = z.object({ responseUrl: z.string().nullable() });
export type ModalContext = z.infer<typeof ModalContext>;

const plain = (text: string) => ({ type: 'plain_text' as const, text });
const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

function option(value: string, text: string) {
  return { text: plain(clip(text, OPTION_TEXT_MAX)), value };
}

/** The "New Tail issue" modal. Projects are those the linked user may create issues in. */
export function issueModal(input: {
  projects: readonly ModalProject[];
  title?: string;
  body?: string;
  context: ModalContext;
}): SlackView {
  const projects = input.projects
    .slice(0, MAX_OPTIONS)
    .map((p) => option(p.id, `${p.key} · ${p.name}`));
  const types = ISSUE_TYPES.map((type) => option(type, TYPE_LABELS[type]));
  return {
    type: 'modal',
    callback_id: MODAL_ID,
    title: plain('New Tail issue'),
    submit: plain('Create'),
    close: plain('Cancel'),
    private_metadata: JSON.stringify(input.context),
    blocks: [
      {
        type: 'input',
        block_id: 'project',
        label: plain('Project'),
        element: {
          type: 'static_select',
          action_id: 'value',
          options: projects,
          ...(projects.length === 1 && { initial_option: projects[0] }),
        },
      },
      {
        type: 'input',
        block_id: 'title',
        label: plain('Title'),
        element: {
          type: 'plain_text_input',
          action_id: 'value',
          max_length: TITLE_MAX,
          ...(input.title && { initial_value: clip(input.title, TITLE_MAX) }),
        },
      },
      {
        type: 'input',
        block_id: 'body',
        optional: true,
        label: plain('Description'),
        element: {
          type: 'plain_text_input',
          action_id: 'value',
          multiline: true,
          max_length: BODY_MAX,
          ...(input.body && { initial_value: clip(input.body, BODY_MAX) }),
        },
      },
      {
        type: 'input',
        block_id: 'type',
        label: plain('Type'),
        element: {
          type: 'static_select',
          action_id: 'value',
          options: types,
          initial_option: types.find((t) => t.value === 'task'),
        },
      },
    ],
  };
}

const Text = z.object({ value: z.string().nullish() });
const Selected = z.object({ selected_option: z.object({ value: z.string() }).nullish() });

const StateValues = z.object({
  project: z.object({ value: Selected }),
  title: z.object({ value: Text }),
  body: z.object({ value: Text }).optional(),
  type: z.object({ value: Selected }),
});

export type Submission = {
  projectId: ProjectId;
  title: string;
  body: string;
  type: IssueType;
};

/** Reads the submitted modal, or says which field is wrong in Slack's `errors` shape. */
export function parseSubmission(
  values: unknown,
): { ok: true; value: Submission } | { ok: false; errors: Record<string, string> } {
  const state = StateValues.safeParse(values);
  if (!state.success) return { ok: false, errors: { title: 'Fill in the project and title.' } };
  const project = ProjectId.safeParse(state.data.project.value.selected_option?.value);
  if (!project.success) return { ok: false, errors: { project: 'Choose a project.' } };
  const type = IssueType.safeParse(state.data.type.value.selected_option?.value);
  if (!type.success) return { ok: false, errors: { type: 'Choose a type.' } };
  return {
    ok: true,
    value: {
      projectId: project.data,
      title: state.data.title.value.value ?? '',
      body: state.data.body?.value.value ?? '',
      type: type.data,
    },
  };
}
