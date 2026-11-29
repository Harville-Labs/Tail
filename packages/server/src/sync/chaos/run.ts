/**
 * Runs the convergence harness over many seeds against TEST_DATABASE_URL (it empties that
 * database). Prints each failing seed with how to replay it.
 *
 *   bun packages/server/src/sync/chaos/run.ts --seeds 500
 *   bun packages/server/src/sync/chaos/run.ts --seed 17 --verbose
 */
import { parseArgs } from 'node:util';
import { getConfig } from '../../config.ts';
import { describeFailure, openHarness } from './harness.ts';

const { values } = parseArgs({
  options: {
    seed: { type: 'string' },
    seeds: { type: 'string', default: '100' },
    from: { type: 'string', default: '1' },
    steps: { type: 'string', default: '40' },
    verbose: { type: 'boolean', default: false },
  },
});
const databaseUrl = getConfig().testDatabaseUrl;
if (!databaseUrl) {
  throw new Error('Set TEST_DATABASE_URL to a throwaway database; the harness empties it.');
}
const first = Number(values.seed ?? values.from);
const count = values.seed ? 1 : Number(values.seeds);
const harness = await openHarness(databaseUrl);
const failed: number[] = [];
const tally = new Map<string, number>();
const started = Date.now();
for (let seed = first; seed < first + count; seed++) {
  const report = await harness.run(seed, { steps: Number(values.steps) });
  if (values.verbose) console.info(report.log.join('\n'));
  if (report.problems.length === 0) continue;
  failed.push(seed);
  console.info(describeFailure(report));
  for (const problem of new Set(report.problems.map((p) => /^\[[^\]]+\]/.exec(p)?.[0] ?? p))) {
    const kind = problem;
    tally.set(kind, (tally.get(kind) ?? 0) + 1);
  }
}
await harness.close();
const seconds = ((Date.now() - started) / 1000).toFixed(0);
console.info(`\n${count - failed.length} of ${count} seeds converged in ${seconds}s.`);
if (failed.length > 0) {
  console.info(`Failing seeds: ${failed.join(', ')}`);
  for (const [kind, n] of [...tally].sort((a, b) => b[1] - a[1]))
    console.info(`  ${kind} in ${n} seeds`);
  process.exit(1);
}
