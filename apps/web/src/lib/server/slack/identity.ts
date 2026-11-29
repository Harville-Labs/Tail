import type { UserActor } from '@tail/domain';
import type { ChatWorkspace, Services, Signer, SlackApi } from '@tail/server';
import { z } from 'zod';

export const LINK_PURPOSE = 'slack-link';
const LINK_TTL_MS = 15 * 60_000;

/** What a link URL proves: this Slack user in this Slack team asked to be linked. */
export const LinkToken = z.object({ teamId: z.string().min(1), userId: z.string().min(1) });

export type SlackIdentityDeps = {
  services: Services;
  slack: SlackApi;
  signer: Signer;
  origin: string;
};

export type SlackIdentity =
  | { kind: 'linked'; actor: UserActor; workspace: ChatWorkspace }
  | { kind: 'message'; text: string };

export const NOT_INSTALLED =
  'Tail is not connected to this Slack workspace yet. A project maintainer can connect it from the project’s notification settings in Tail.';

/** The Slack user's name and confirmed email, each null when Slack won't say. */
export async function slackProfile(
  deps: Pick<SlackIdentityDeps, 'slack'>,
  workspace: ChatWorkspace,
  userId: string,
): Promise<{ name: string | null; verifiedEmail: string | null }> {
  if (!workspace.botToken) return { name: null, verifiedEmail: null };
  try {
    const { user } = await deps.slack.client(workspace.botToken).users.info({ user: userId });
    const email = user?.profile?.email;
    return {
      name: user?.profile?.display_name || user?.real_name || user?.name || null,
      verifiedEmail: email && user?.is_email_confirmed ? email : null,
    };
  } catch (error) {
    console.warn('slack: users.info failed:', error instanceof Error ? error.message : 'unknown');
    return { name: null, verifiedEmail: null };
  }
}

/**
 * Finds the Tail user behind a Slack user: a stored link, else the Tail user with the same
 * verified email. Anyone else is told how to link their account.
 */
export async function identifySlackUser(
  deps: SlackIdentityDeps,
  teamId: string,
  userId: string,
): Promise<SlackIdentity> {
  const workspace = await deps.services.chat.findWorkspace('slack', teamId);
  if (!workspace) return { kind: 'message', text: NOT_INSTALLED };
  const linked = await deps.services.chat.linkedActor(workspace, userId);
  if (linked) return { kind: 'linked', actor: linked, workspace };

  const { verifiedEmail } = await slackProfile(deps, workspace, userId);
  if (verifiedEmail) {
    const actor = await deps.services.chat.linkByVerifiedEmail(workspace, userId, verifiedEmail);
    if (actor) return { kind: 'linked', actor, workspace };
  }
  const token = deps.signer.sign(LINK_PURPOSE, { teamId, userId }, LINK_TTL_MS);
  const url = `${deps.origin}/integrations/slack/link?token=${encodeURIComponent(token)}`;
  return {
    kind: 'message',
    text: `Link your Slack account to Tail first: <${url}|sign in to Tail and link it>, then try again. The link works for 15 minutes.`,
  };
}
