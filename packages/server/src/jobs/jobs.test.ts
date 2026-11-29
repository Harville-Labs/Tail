import { describe, expect, test } from 'bun:test';
import { IssueId } from '@tail/domain';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { RetryLater, runJob } from './index.ts';

const issueId = IssueId.parse('0193a0d2-0000-7000-8000-000000000001');

describe.skipIf(!testDatabaseUrl)('enqueue', () => {
  const t = useTestDatabase();

  test('a job enqueued in a transaction that rolls back is never sent', async () => {
    const { db, jobs } = t();
    await expect(
      db.transaction(async (tx) => {
        await jobs.enqueue('sync.push-issue', { issueId }, { tx });
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect(await jobs.boss.findJobs('sync.push-issue')).toEqual([]);
    await db.transaction(async (tx) => {
      await createUser(tx);
      await jobs.enqueue('sync.push-issue', { issueId }, { tx });
    });
    expect((await jobs.boss.findJobs('sync.push-issue')).map((j) => j.data)).toEqual([{ issueId }]);
  });

  test('an invalid payload is rejected before it reaches the queue', async () => {
    const { jobs } = t();
    await expect(
      jobs.enqueue('sync.push-issue', { issueId: 'not-a-uuid' as IssueId }),
    ).rejects.toThrow();
  });

  test('sync queues retry with exponential backoff and the poll retries less', async () => {
    const { jobs } = t();
    expect(await jobs.boss.getQueue('sync.push-issue')).toMatchObject({
      retryLimit: 6,
      retryDelay: 15,
      retryBackoff: true,
      retryDelayMax: 600,
    });
    expect(await jobs.boss.getQueue('sync.poll')).toMatchObject({ retryLimit: 2 });
  });

  test('a handler that must wait completes and queues a copy for the retry time', async () => {
    const { jobs } = t();
    const at = new Date(Date.now() + 60_000);
    await runJob(
      jobs,
      'sync.push-issue',
      { id: 'j1', data: { issueId }, retryCount: 0 },
      async () => {
        throw new RetryLater(at, 'GitHub rate limit reached.');
      },
    );
    const [queued] = await jobs.boss.findJobs('sync.push-issue');
    expect(queued?.data).toEqual({ issueId });
    expect(queued?.startAfter.getTime()).toBeGreaterThanOrEqual(at.getTime() - 1000);
  });
});
