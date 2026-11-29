import { type FetchFunction, LogLevel, WebClient } from '@slack/web-api';
import { CHAT_CALL_TIMEOUT_MS } from '../types.ts';

/** Keep in step with deploy/slack/manifest.yaml; slack.test.ts checks it. */
export const SLACK_BOT_SCOPES = [
  'commands',
  'chat:write',
  'chat:write.public',
  'users:read',
  'users:read.email',
] as const;

/** The message shortcut's callback ID, set in the manifest. */
export const SLACK_SHORTCUT_ID = 'create_tail_issue';

/** A Block Kit view, as `views.open` takes it. */
export type SlackView = Parameters<WebClient['views']['open']>[0]['view'];

export type SlackApi = {
  client(token?: string): WebClient;
  authorizeUrl: string;
};

/**
 * Slack Web API clients. Calls are not retried here: jobs retry through pg-boss, and
 * interactive requests must answer Slack within three seconds.
 */
export function createSlackApi(options: { apiUrl: string; fetch?: FetchFunction }): SlackApi {
  return {
    client: (token) =>
      new WebClient(token, {
        slackApiUrl: options.apiUrl,
        retryConfig: { retries: 0 },
        timeout: CHAT_CALL_TIMEOUT_MS,
        rejectRateLimitedCalls: true,
        logLevel: LogLevel.ERROR,
        ...(options.fetch && { fetch: options.fetch }),
      }),
    authorizeUrl: new URL('/oauth/v2/authorize', options.apiUrl).toString(),
  };
}
