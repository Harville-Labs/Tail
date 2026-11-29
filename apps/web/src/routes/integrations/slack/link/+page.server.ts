import { error } from '@sveltejs/kit';
import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { LINK_PURPOSE, LinkToken, slackProfile } from '#lib/server/slack/identity.ts';
import { slackRuntime } from '#lib/server/slack/route.ts';
import type { Actions, PageServerLoad } from './$types';

const EXPIRED = 'This link has expired. Run /tail in Slack again to get a new one.';

async function resolveLink(token: string) {
  const { deps } = await slackRuntime();
  const link = deps.signer.verify(LINK_PURPOSE, token, LinkToken);
  if (!link) error(400, EXPIRED);
  const workspace = await deps.services.chat.findWorkspace('slack', link.teamId);
  if (!workspace) error(404, 'That Slack workspace is no longer connected to Tail.');
  return { deps, link, workspace };
}

export const load: PageServerLoad = async ({ locals, url }) => {
  requireSession(locals, url);
  const token = url.searchParams.get('token') ?? '';
  const { deps, link, workspace } = await resolveLink(token);
  const { name } = await slackProfile(deps, workspace, link.userId);
  return { token, workspaceName: workspace.name, slackName: name ?? link.userId };
};

export const actions: Actions = {
  default: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const { deps, link, workspace } = await resolveLink(
      formText(await request.formData(), 'token'),
    );
    try {
      await deps.services.chat.linkToMe(actor, workspace.id, link.userId);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { linked: true };
  },
};
