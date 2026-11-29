import { error } from '@sveltejs/kit';
import { ChatProvider } from '@tail/domain';
import { LINK_PURPOSE, LinkToken, PROVIDER_NAMES } from '#lib/server/chat.ts';
import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

async function resolveLink(providerParam: string, token: string) {
  const provider = ChatProvider.safeParse(providerParam);
  if (!provider.success) error(404, 'Not found');
  const rt = await runtime();
  if (!rt.config[provider.data]) {
    error(404, `${PROVIDER_NAMES[provider.data]} is not configured on this Tail server.`);
  }
  const link = rt.signer.verify(LINK_PURPOSE, token, LinkToken);
  if (!link || link.provider !== provider.data) {
    error(
      400,
      `This link has expired. Run /tail in ${PROVIDER_NAMES[provider.data]} again to get a new one.`,
    );
  }
  const workspace = await rt.services.chat.findWorkspace(link.provider, link.workspace);
  if (!workspace) {
    error(404, `That ${PROVIDER_NAMES[link.provider]} workspace is no longer connected to Tail.`);
  }
  return { services: rt.services, link, workspace };
}

export const load: PageServerLoad = async ({ locals, url, params }) => {
  requireSession(locals, url);
  const token = url.searchParams.get('token') ?? '';
  const { link, workspace } = await resolveLink(params.provider, token);
  return {
    token,
    provider: PROVIDER_NAMES[link.provider],
    workspaceName: workspace.name,
    chatName: link.name ?? link.user,
  };
};

export const actions: Actions = {
  default: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const { services, link, workspace } = await resolveLink(
      params.provider,
      formText(await request.formData(), 'token'),
    );
    try {
      await services.chat.linkToMe(actor, workspace.id, link.user);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { linked: true };
  },
};
