import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { testDatabaseUrl } from '../testing.ts';
import { connect } from './client.ts';
import { migrationsFolder } from './migrate.ts';

const DATABASE = 'tail_test_planning_migration';

/** The migrations up to, but not including, the one that adds planning fields. */
async function foldersBeforePlanning(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'tail-migrations-'));
  await cp(migrationsFolder, folder, { recursive: true });
  const journalPath = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { tag: string }[];
  };
  const planning = journal.entries.findIndex((e) => e.tag.endsWith('_planning_fields'));
  if (planning < 1) throw new Error('No planning fields migration.');
  journal.entries = journal.entries.slice(0, planning);
  await writeFile(journalPath, JSON.stringify(journal));
  return folder;
}

describe.skipIf(!testDatabaseUrl)('the planning fields migration', () => {
  let url = '';
  let oldFolder = '';
  const admin = () => connect(testDatabaseUrl ?? '', { max: 1 });

  beforeAll(async () => {
    const handle = admin();
    await handle.db.execute(sql.raw(`drop database if exists ${DATABASE} with (force)`));
    await handle.db.execute(sql.raw(`create database ${DATABASE}`));
    await handle.close();
    const target = new URL(testDatabaseUrl ?? '');
    target.pathname = `/${DATABASE}`;
    url = target.toString();
    oldFolder = await foldersBeforePlanning();
  });

  afterAll(async () => {
    if (oldFolder) await rm(oldFolder, { recursive: true, force: true });
    const handle = admin();
    await handle.db.execute(sql.raw(`drop database if exists ${DATABASE} with (force)`));
    await handle.close();
  });

  test('existing issues get no milestone, due date, or estimate, and negative estimates are refused', async () => {
    const handle = connect(url, { max: 1 });
    try {
      await migrate(handle.db, { migrationsFolder: oldFolder });
      const [project] = await handle.db.execute<{ id: string }>(sql`
        insert into projects (key, name) values ('ONE', 'One') returning id`);
      const [status] = await handle.db.execute<{ id: string }>(sql`
        insert into project_statuses (project_id, name, category, color, position)
        values (${project?.id}, 'Triage', 'triage', '#e5a50a', 0) returning id`);
      await handle.db.execute(sql`
        insert into issues (project_id, number, title, status_id, source)
        values (${project?.id}, 1, 'Old issue', ${status?.id}, 'web')`);

      await migrate(handle.db, { migrationsFolder });

      const [issue] = await handle.db.execute<Record<string, unknown>>(sql`
        select milestone_id, due_date, estimate from issues where number = 1`);
      expect(issue).toEqual({ milestone_id: null, due_date: null, estimate: null });
      const [milestones] = await handle.db.execute<{ n: number }>(sql`
        select count(*)::int as n from milestones`);
      expect(milestones?.n).toBe(0);
      const negative = handle.db
        .execute(sql`update issues set estimate = -1 where number = 1`)
        .then(() => 'saved');
      expect(await negative.catch(() => 'refused')).toBe('refused');
    } finally {
      await handle.close();
    }
  });
});
