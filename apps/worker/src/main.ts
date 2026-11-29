import { getConfig, registerHandlers, startRuntime } from '@tail/server';

const runtime = await startRuntime({
  config: getConfig(),
  role: 'worker',
  onError: (error) => console.error('worker: job queue error:', error.message),
});
await registerHandlers(runtime);
console.info('worker: started');

async function shutdown(signal: string) {
  console.info(`worker: ${signal} received, stopping`);
  await runtime.close();
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
