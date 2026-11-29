import { ProjectId, type UserActor, UserId } from '@tail/domain';
import {
  ForbiddenError,
  InvalidInputError,
  SLACK_BOT_SCOPES,
  type SlackConfig,
} from '@tail/server';
import { z } from 'zod';
import type { SlackIdentityDeps } from './identity.ts';

const STATE_PURPOSE = 'slack-oauth';
const STATE_TTL_MS = 10 * 60_000;
const OAuthState = z.object({ userId: UserId, projectId: ProjectId });

export type OAuthDeps = SlackIdentityDeps & { slackConfig: SlackConfig };

const redirectUri = (origin: string) => `${origin}/integrations/slack/oauth`;
const settingsPath = (projectKey: string, outcome: string) =>
  `/projects/${projectKey}/settings/notifications?slack=${outcome}`;

/** Where to send a maintainer to install the Slack app, with state bound to them and the project. */
export async function startInstall(
  deps: OAuthDeps,
  actor: UserActor,
  projectKey: string,
): Promise<string> {
  const project = await deps.services.projects.getByKey(actor, projectKey);
  await deps.services.chat.listWorkspaces(actor, project.id);
  const url = new URL(deps.slack.authorizeUrl);
  url.searchParams.set('client_id', deps.slackConfig.clientId);
  url.searchParams.set('scope', SLACK_BOT_SCOPES.join(','));
  url.searchParams.set('redirect_uri', redirectUri(deps.origin));
  url.searchParams.set(
    'state',
    deps.signer.sign(STATE_PURPOSE, { userId: actor.userId, projectId: project.id }, STATE_TTL_MS),
  );
  return url.toString();
}

/** Trades Slack's code for a bot token and stores it. Returns the settings page to go back to. */
export async function finishInstall(
  deps: OAuthDeps,
  actor: UserActor,
  params: URLSearchParams,
): Promise<string> {
  const state = deps.signer.verify(STATE_PURPOSE, params.get('state') ?? '', OAuthState);
  if (!state || state.userId !== actor.userId) {
    throw new ForbiddenError(
      'This Slack install link expired or was started by someone else. Start again from the project’s notification settings.',
    );
  }
  const project = await deps.services.projects.get(actor, state.projectId);
  const code = params.get('code');
  if (!code) return settingsPath(project.key, 'denied');
  const result = await deps.slack.client().oauth.v2.access({
    client_id: deps.slackConfig.clientId,
    client_secret: deps.slackConfig.clientSecret,
    code,
    redirect_uri: redirectUri(deps.origin),
  });
  if (!result.access_token || !result.team?.id) {
    throw new InvalidInputError('Slack did not return a bot token. Try installing again.');
  }
  await deps.services.chat.install(actor, project.id, {
    provider: 'slack',
    externalId: result.team.id,
    name: result.team.name ?? result.team.id,
    botToken: result.access_token,
  });
  return settingsPath(project.key, 'connected');
}
