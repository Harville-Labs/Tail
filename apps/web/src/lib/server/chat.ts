import { ChatProvider, can, type UserActor } from '@tail/domain';
import type { ProjectView, Services, Signer } from '@tail/server';
import { z } from 'zod';

export const LINK_PURPOSE = 'chat-link';
const LINK_TTL_MS = 15 * 60_000;

/**
 * What a link URL proves: this chat user, in this workspace (a Slack team, or the Discord
 * application), asked to be linked. `name` is their chat display name, shown on the page.
 */
export const LinkToken = z.object({
  provider: ChatProvider,
  workspace: z.string().min(1),
  user: z.string().min(1),
  name: z.string().max(200).nullable(),
});
export type LinkToken = z.infer<typeof LinkToken>;

export const PROVIDER_NAMES = { slack: 'Slack', discord: 'Discord' } as const;

/** A signed, 15-minute link to the page where a signed-in Tail user links this chat user. */
export function chatLinkUrl(deps: { signer: Signer; origin: string }, link: LinkToken): string {
  const token = deps.signer.sign(LINK_PURPOSE, link, LINK_TTL_MS);
  return `${deps.origin}/integrations/${link.provider}/link?token=${encodeURIComponent(token)}`;
}

/** The projects a chat user's Tail account may create issues in, for the issue form. */
export async function creatableProjects(
  services: Services,
  actor: UserActor,
): Promise<ProjectView[]> {
  return (await services.projects.list(actor)).filter(
    (p) => p.role !== null && can(p.role, 'issue.create'),
  );
}

export const NO_PROJECTS =
  'You can’t create issues in any Tail project yet. Ask a project owner to add you.';
