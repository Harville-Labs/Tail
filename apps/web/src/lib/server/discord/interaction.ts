import { ProjectId } from '@tail/domain';
import { escapeDiscord } from '@tail/server';
import { z } from 'zod';

export const InteractionType = { ping: 1, command: 2, autocomplete: 4, modalSubmit: 5 } as const;
const ResponseType = { pong: 1, message: 4, autocomplete: 8, modal: 9 } as const;
const EPHEMERAL = 1 << 6;
const NO_MENTIONS = { parse: [] };

export const MODAL_PREFIX = 'tail_issue:';
const TITLE_MAX = 256;
const BODY_MAX = 4000;
const MODAL_TITLE_MAX = 45;
const CHOICE_MAX = 100;
const MAX_CHOICES = 25;

const DiscordUser = z.object({
  id: z.string().min(1),
  username: z.string().optional(),
  global_name: z.string().nullish(),
});

const Option = z.object({
  name: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  focused: z.boolean().optional(),
});

export const Interaction = z.object({
  type: z.number().int(),
  member: z.object({ user: DiscordUser }).optional(),
  user: DiscordUser.optional(),
  data: z.unknown().optional(),
});
export type Interaction = z.infer<typeof Interaction>;

export const CommandData = z.object({
  name: z.string(),
  options: z.array(Option).default([]),
});
export type CommandData = z.infer<typeof CommandData>;

export const ModalData = z.object({ custom_id: z.string(), components: z.array(z.unknown()) });

/** The user who sent an interaction: the guild member in a server, or the user in a DM. */
export function sender(interaction: Interaction) {
  const user = interaction.member?.user ?? interaction.user;
  if (!user) return null;
  return { id: user.id, name: user.global_name || user.username || null };
}

export function optionValue(data: CommandData, name: string): string {
  const value = data.options.find((o) => o.name === name)?.value;
  return typeof value === 'string' ? value.trim() : '';
}

export const pong = () => Response.json({ type: ResponseType.pong });

export const ephemeral = (content: string) =>
  Response.json({
    type: ResponseType.message,
    data: { content, flags: EPHEMERAL, allowed_mentions: NO_MENTIONS },
  });

export const choices = (projects: readonly { key: string; name: string }[]) =>
  Response.json({
    type: ResponseType.autocomplete,
    data: {
      choices: projects.slice(0, MAX_CHOICES).map((p) => ({
        name: clip(`${p.key} · ${p.name}`, CHOICE_MAX),
        value: p.key,
      })),
    },
  });

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

/** A masked link that Discord shows without an embed preview. */
export const link = (url: string, label: string) => `[${escapeDiscord(label)}](<${url}>)`;

/** The "New issue" modal for one project. The project id travels in the custom id. */
export function issueModal(project: { id: ProjectId; key: string }, title: string): Response {
  return Response.json({
    type: ResponseType.modal,
    data: {
      custom_id: `${MODAL_PREFIX}${project.id}`,
      title: clip(`New issue in ${project.key}`, MODAL_TITLE_MAX),
      components: [
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: 'title',
              label: 'Title',
              style: 1,
              min_length: 1,
              max_length: TITLE_MAX,
              required: true,
              ...(title && { value: clip(title, TITLE_MAX) }),
            },
          ],
        },
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: 'body',
              label: 'Description',
              style: 2,
              max_length: BODY_MAX,
              required: false,
            },
          ],
        },
      ],
    },
  });
}

/** Every text input's value in a submitted modal, by custom id, whatever the layout nesting. */
function inputValues(components: unknown, into = new Map<string, string>()) {
  if (Array.isArray(components)) {
    for (const item of components) inputValues(item, into);
  } else if (components && typeof components === 'object') {
    const c = components as Record<string, unknown>;
    if (typeof c.custom_id === 'string' && typeof c.value === 'string') {
      into.set(c.custom_id, c.value);
    }
    inputValues(c.components, into);
    inputValues(c.component, into);
  }
  return into;
}

/** The project and fields from a submitted issue modal, or null if it isn't one. */
export function parseModal(data: z.infer<typeof ModalData>) {
  if (!data.custom_id.startsWith(MODAL_PREFIX)) return null;
  const projectId = ProjectId.safeParse(data.custom_id.slice(MODAL_PREFIX.length));
  if (!projectId.success) return null;
  const values = inputValues(data.components);
  return {
    projectId: projectId.data,
    title: values.get('title') ?? '',
    body: values.get('body') ?? '',
  };
}
