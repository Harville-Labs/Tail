import { describe, expect, test } from 'bun:test';
import type { JobPayload } from '../jobs/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { InvalidInputError } from './errors.ts';

async function fanOutAll(env: TestDb) {
  for (const job of await env.jobs.boss.findJobs('issue-event.fan-out')) {
    await env.jobs.boss.deleteJob('issue-event.fan-out', job.id);
    await env.services.inbox.fanOut(job.data as JobPayload<'issue-event.fan-out'>);
  }
}

describe.skipIf(!testDatabaseUrl)('my issues', () => {
  const t = useTestDatabase();

  async function setup(env: TestDb) {
    const ada = await createUser(env.db, { name: 'Ada' });
    const bea = await createUser(env.db, { name: 'Bea' });
    const shop = await env.services.projects.create(ada, { key: 'SHOP', name: 'Shop' });
    const docs = await env.services.projects.create(ada, { key: 'DOCS', name: 'Docs' });
    const secret = await env.services.projects.create(ada, { key: 'SEC', name: 'Secret' });
    for (const project of [shop, docs]) {
      await env.services.memberships.add(ada, project.id, { email: bea.email, role: 'member' });
    }
    return { ada, bea, shop, docs, secret };
  }

  test('each view spans every project the user belongs to and nothing else', async () => {
    const env = t();
    const { ada, bea, shop, docs, secret } = await setup(env);
    const assigned = await env.services.issues.create(ada, shop.id, {
      title: 'Assigned in Shop',
      assigneeId: bea.userId,
    });
    const reported = await env.services.issues.create(bea, docs.id, { title: 'Reported in Docs' });
    const watched = await env.services.issues.create(ada, docs.id, { title: 'Watched in Docs' });
    await env.services.alertSettings.setIssueWatch(bea, watched.id, true);
    const mentioned = await env.services.issues.create(ada, shop.id, { title: 'Mentioned' });
    await env.services.comments.create(ada, mentioned.id, { body: 'What do you think, @Bea?' });
    const commented = await env.services.issues.create(ada, shop.id, { title: 'Commented' });
    await env.services.comments.create(bea, commented.id, { body: 'Seen it.' });
    await env.services.issues.create(ada, shop.id, { title: 'Unrelated' });
    await env.services.issues.create(ada, secret.id, {
      title: 'Not a member here',
      assigneeId: ada.userId,
    });
    await fanOutAll(env);

    const titles = async (view: 'assigned' | 'reported' | 'subscribed' | 'recent') =>
      (await env.services.myIssues.list(bea, { view, state: undefined })).issues
        .map((i) => i.title)
        .sort();
    expect(await titles('assigned')).toEqual([assigned.title]);
    expect(await titles('reported')).toEqual([reported.title]);
    expect(await titles('subscribed')).toEqual([mentioned.title, watched.title].sort());
    expect(await titles('recent')).toEqual(
      [assigned.title, reported.title, watched.title, mentioned.title, commented.title].sort(),
    );
    const ada_ = await env.services.myIssues.list(ada, { view: 'assigned' });
    expect(ada_.issues.map((i) => i.key)).toEqual(['SEC-1']);
    expect(await env.services.myIssues.labelNames(bea)).toEqual([]);
  });

  test('filters narrow a view, the newest update comes first, and pages follow the cursor', async () => {
    const env = t();
    const { ada, bea, shop, docs } = await setup(env);
    const made = [];
    for (const [project, title, priority] of [
      [shop, 'Search is slow', 'high'],
      [docs, 'Search docs are missing', 'low'],
      [shop, 'Cart forgets items', 'high'],
    ] as const) {
      made.push(
        await env.services.issues.create(ada, project.id, {
          title,
          priority,
          assigneeId: bea.userId,
        }),
      );
    }
    const [first] = made;
    if (!first) throw new Error('No issue.');
    await env.services.issues.update(ada, first.id, {
      version: first.version,
      title: 'Search is slower',
    });

    const all = await env.services.myIssues.list(bea, { view: 'assigned' });
    expect(all.issues.map((i) => i.key)).toEqual(['SHOP-1', 'SHOP-2', 'DOCS-1']);
    const high = await env.services.myIssues.list(bea, { priority: ['high'], q: 'search' });
    expect(high.issues.map((i) => i.title)).toEqual(['Search is slower']);

    const page1 = await env.services.myIssues.list(bea, { limit: 2 });
    expect(page1.issues).toHaveLength(2);
    const page2 = await env.services.myIssues.list(bea, {
      limit: 2,
      cursor: page1.nextCursor ?? '',
    });
    expect(page2.issues.map((i) => i.key)).toEqual(['DOCS-1']);
    expect(page2.nextCursor).toBeNull();
    await expect(env.services.myIssues.list(bea, { cursor: 'nope' })).rejects.toThrow(
      InvalidInputError,
    );
  });
});
