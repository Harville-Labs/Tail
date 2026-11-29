import { getConfig, registerHandlers, startRuntime } from '@tail/server';
import { serveHealth } from './health.ts';

const runtime = await startRuntime({
  config: getConfig(),
  role: 'worker',
  onError: (error) => console.error('worker: job queue error:', error.message),
});
await registerHandlers(runtime);
const health = serveHealth({ port: 8080, healthy: () => runtime.healthy() });
console.info(`worker: started, health on :${health.port}/healthz`);

async function shutdown(signal: string) {
  console.info(`worker: ${signal} received, stopping`);
  await health.stop();
  await runtime.close();
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
