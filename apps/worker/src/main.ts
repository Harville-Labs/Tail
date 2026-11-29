import { setTimeout as sleep } from 'node:timers/promises';
import { getConfig, registerHandlers, schemaReady, startRuntime } from '@tail/server';
import { serveHealth } from './health.ts';

const config = getConfig();
const runtime = await startRuntime({
  config,
  role: 'worker',
  onError: (error) => console.error('worker: job queue error:', error.message),
});
const health = serveHealth({ port: config.workerHealthPort, healthy: () => runtime.healthy() });
// On a fresh Helm install with the bundled Postgres, the migration Job runs only once this pod
// is ready, so the worker reports healthy and waits for the schema instead of crashing.
if (!(await schemaReady(runtime.db))) {
  console.info('worker: waiting for migrations (the migrate Job, or bun run db:migrate)');
  while (!(await schemaReady(runtime.db))) await sleep(2000);
}
await registerHandlers(runtime);
console.info(`worker: started, health on :${health.port}/healthz`);

async function shutdown(signal: string) {
  console.info(`worker: ${signal} received, stopping`);
  await health.stop();
  await runtime.close();
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
