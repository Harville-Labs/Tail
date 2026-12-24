import {
  confirmRedirectUri,
  gitlabLinkActions,
  openChecklist,
  unlink,
} from "#lib/server/account-link-actions.ts";
import { orHttpError, requireSession } from "#lib/server/guards.ts";
import { runtime } from "#lib/server/runtime.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const [linkable, links, githubRedirectReady] = await Promise.all([
    orHttpError(services.accountLinks.linkable(actor)),
    orHttpError(services.accountLinks.listMine(actor)),
    services.githubAppChecklist.redirectUriReady(),
  ]);
  return {
    linkable,
    links,
    linked: url.searchParams.get("linked"),
    githubRedirectReady: githubRedirectReady ?? false,
    checklist: githubRedirectReady === false ? await orHttpError(openChecklist(locals)) : null,
  };
};

export const actions: Actions = {
  unlink,
  ...gitlabLinkActions,
  confirmRedirectUri,
};
