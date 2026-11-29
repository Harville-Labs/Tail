import { json } from '@sveltejs/kit';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
  const healthy = await runtime()
    .then((r) => r.healthy())
    .catch(() => false);
  return healthy
    ? json({ status: 'ok' })
    : json({ status: 'unavailable', reason: 'database' }, { status: 503 });
};
