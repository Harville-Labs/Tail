import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { testDatabaseUrl } from '../../testing.ts';
import { describeFailure, type Harness, openHarness } from './harness.ts';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

describe.skipIf(!testDatabaseUrl)('sync converges under injected faults', () => {
  let harness: Harness;
  beforeAll(async () => {
    harness = await openHarness(testDatabaseUrl ?? '');
  });
  afterAll(async () => {
    await harness.close();
  });

  for (const seed of SEEDS) {
    test(`seed ${seed}`, async () => {
      const report = await harness.run(seed);
      expect(report.problems, describeFailure(report)).toEqual([]);
    }, 30_000);
  }
});
