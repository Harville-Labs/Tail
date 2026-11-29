import { webhookHandler } from '#lib/server/webhooks.ts';

export const POST = webhookHandler('github');
