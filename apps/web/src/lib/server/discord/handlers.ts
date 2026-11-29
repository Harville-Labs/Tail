import type { UserActor } from '@tail/domain';
import { issuePath, parseIssueKey } from '@tail/domain';
import {
  DISCORD_COMMAND_NAME,
  type DiscordVerifier,
  ServiceError,
  type Services,
  type Signer,
} from '@tail/server';
import { chatLinkUrl, creatableProjects, NO_PROJECTS } from '../chat.ts';
import {
  CommandData,
  choices,
  ephemeral,
  Interaction,
  InteractionType,
  issueModal,
  link,
  ModalData,
  optionValue,
  parseModal,
  pong,
  sender,
} from './interaction.ts';

export type DiscordRequest = { headers: Headers; rawBody: string };

export type DiscordDeps = {
  services: Services;
  signer: Signer;
  origin: string;
  applicationId: string;
  verify: DiscordVerifier;
  nowSeconds?: () => number;
};

type Caller = { kind: 'linked'; actor: UserActor } | { kind: 'unlinked'; linkMessage: string };

const unauthorized = () =>
  new Response('The Discord signature is missing or wrong.', { status: 401 });
const malformed = () => new Response('Tail could not read this Discord request.', { status: 400 });

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The Tail user behind a Discord user. Discord user ids are global, so links belong to one
 * workspace per Discord application, created on first use.
 */
async function identify(
  deps: DiscordDeps,
  user: { id: string; name: string | null },
): Promise<Caller> {
  const workspace = await deps.services.chat.ensureWorkspace(
    'discord',
    deps.applicationId,
    `Discord app ${deps.applicationId}`,
  );
  const actor = await deps.services.chat.linkedActor(workspace, user.id);
  if (actor) return { kind: 'linked', actor };
  const url = chatLinkUrl(deps, {
    provider: 'discord',
    workspace: deps.applicationId,
    user: user.id,
    name: user.name,
  });
  return {
    kind: 'unlinked',
    linkMessage: `Link your Discord account to Tail first: ${link(url, 'sign in to Tail and link it')}, then try again. The link works for 15 minutes.`,
  };
}

async function autocomplete(deps: DiscordDeps, caller: Caller, data: CommandData) {
  if (caller.kind === 'unlinked') return choices([]);
  const typed = (data.options.find((o) => o.focused)?.value ?? '').toString().toLowerCase();
  const projects = await creatableProjects(deps.services, caller.actor);
  return choices(
    projects.filter(
      (p) => p.key.toLowerCase().includes(typed) || p.name.toLowerCase().includes(typed),
    ),
  );
}

async function command(deps: DiscordDeps, caller: Caller, data: CommandData) {
  if (caller.kind === 'unlinked') return ephemeral(caller.linkMessage);
  const projects = await creatableProjects(deps.services, caller.actor);
  if (projects.length === 0) return ephemeral(NO_PROJECTS);
  const key = optionValue(data, 'project').toUpperCase();
  const project = projects.find((p) => p.key === key);
  if (!project) {
    return ephemeral(
      `You can’t create issues in a project with the key “${key.slice(0, 32)}”. Pick one of the projects /tail suggests.`,
    );
  }
  return issueModal(project, optionValue(data, 'title'));
}

async function submit(deps: DiscordDeps, caller: Caller, data: unknown) {
  if (caller.kind === 'unlinked') return ephemeral(caller.linkMessage);
  const modal = ModalData.safeParse(data);
  const fields = modal.success ? parseModal(modal.data) : null;
  if (!fields) return ephemeral('Tail did not recognize this form. Run /tail again.');
  const { projectId, ...input } = fields;
  try {
    const issue = await deps.services.issues.create(caller.actor, projectId, input);
    const key = parseIssueKey(issue.key);
    const label = `${issue.key}: ${issue.title}`;
    return ephemeral(`Created ${key ? link(`${deps.origin}${issuePath(key)}`, label) : label}.`);
  } catch (caught) {
    if (caught instanceof ServiceError) {
      return ephemeral(`Tail did not create the issue: ${caught.message}`);
    }
    throw caught;
  }
}

/** `POST /integrations/discord/interactions`: PING, `/tail` and its autocomplete, and the modal. */
export async function discordInteraction(
  req: DiscordRequest,
  deps: DiscordDeps,
): Promise<Response> {
  const signed = deps.verify({
    headers: req.headers,
    rawBody: req.rawBody,
    ...(deps.nowSeconds && { nowSeconds: deps.nowSeconds() }),
  });
  if (!signed) return unauthorized();
  const parsed = Interaction.safeParse(safeJson(req.rawBody));
  if (!parsed.success) return malformed();
  const interaction = parsed.data;
  if (interaction.type === InteractionType.ping) return pong();

  const user = sender(interaction);
  if (!user) return ephemeral('Tail could not tell who sent this.');

  if (interaction.type === InteractionType.modalSubmit) {
    return submit(deps, await identify(deps, user), interaction.data);
  }
  const data = CommandData.safeParse(interaction.data);
  if (!data.success || data.data.name !== DISCORD_COMMAND_NAME) {
    return ephemeral('Tail only answers /tail.');
  }
  const caller = await identify(deps, user);
  if (interaction.type === InteractionType.autocomplete) {
    return autocomplete(deps, caller, data.data);
  }
  if (interaction.type === InteractionType.command) return command(deps, caller, data.data);
  return ephemeral('Tail only answers /tail.');
}
