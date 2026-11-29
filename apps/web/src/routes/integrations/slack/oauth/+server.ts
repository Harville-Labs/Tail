import { redirect } from '@sveltejs/kit';
import { asHttpError, requireSession } from '#lib/server/guards.ts';
import { finishInstall, startInstall } from '#lib/server/slack/oauth.ts';
import { slackRuntime } from '#lib/server/slack/route.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { deps, slackConfig } = await slackRuntime();
  const oauth = { ...deps, slackConfig };
  if (url.searchParams.has('state')) {
    let back: string;
    try {
      back = await finishInstall(oauth, actor, url.searchParams);
    } catch (caught) {
      asHttpError(caught);
    }
    redirect(303, back);
  }
  let authorize: string;
  try {
    authorize = await startInstall(oauth, actor, url.searchParams.get('project') ?? '');
  } catch (caught) {
    asHttpError(caught);
  }
  redirect(303, authorize, { external: [new URL(deps.slack.authorizeUrl).origin] });
};
