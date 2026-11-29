import postgres from 'postgres';
import type { z } from 'zod';
import { INBOX_CHANNEL, InboxChange, LIVE_CHANNEL, LiveChange } from '../services/live.ts';
import type { LiveFeed, LiveFeedHandlers } from './hub.ts';

function parse<T>(schema: z.ZodType<T>, payload: string): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(payload));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * LISTENs for change announcements on one dedicated connection to `url`. The driver reconnects
 * after a dropped connection; announcements sent while it was down are lost, so every reconnect
 * after the first is reported as a `resync`.
 */
export async function listenForChanges(url: string, handlers: LiveFeedHandlers): Promise<LiveFeed> {
  const client = postgres(url, { max: 1, onnotice: () => {} });
  let listening = false;
  try {
    await client.listen(
      LIVE_CHANNEL,
      (payload) => {
        const change = parse(LiveChange, payload);
        if (change) handlers.change(change);
      },
      () => {
        if (listening) handlers.resync();
        listening = true;
      },
    );
    await client.listen(INBOX_CHANNEL, (payload) => {
      const change = parse(InboxChange, payload);
      if (change) handlers.inbox(change);
    });
  } catch (error) {
    await client.end({ timeout: 1 });
    throw error;
  }
  return { close: () => client.end({ timeout: 5 }) };
}
