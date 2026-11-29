import type { LiveMessage } from '@tail/server';

/** Sent every 25 s so proxies keep the stream open and a dead client is noticed. */
export const HEARTBEAT = ': ping\n\n';

/** One server-sent event. Payloads are JSON, so they never contain a newline. */
export function sseEvent(message: LiveMessage | { kind: 'ready' }): string {
  const data = message.kind === 'change' ? JSON.stringify(message.change) : '{}';
  return `event: ${message.kind}\ndata: ${data}\n\n`;
}
