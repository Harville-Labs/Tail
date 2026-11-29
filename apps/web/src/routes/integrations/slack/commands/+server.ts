import { slackCommand } from '#lib/server/slack/handlers.ts';
import { slackEndpoint } from '#lib/server/slack/route.ts';

export const POST = slackEndpoint(slackCommand);
