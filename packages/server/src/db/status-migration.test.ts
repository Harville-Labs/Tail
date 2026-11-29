import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { testDatabaseUrl } from '../testing.ts';
import { connect } from './client.ts';
import { migrationsFolder } from './migrate.ts';

/** The last migration that stored `issues.status` as the old fixed enum. */
const BEFORE_STATUSES = '0013_github_app';
const DATABASE = 'tail_test_status_migration';

async function foldersUpTo(tag: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'tail-migrations-'));
  await cp(migrationsFolder, folder, { recursive: true });
  const journalPath = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { tag: string }[];
  };
  const end = journal.entries.findIndex((e) => e.tag === tag);
  if (end < 0) throw new Error(`No migration ${tag}.`);
  journal.entries = journal.entries.slice(0, end + 1);
  await writeFile(journalPath, JSON.stringify(journal));
  return folder;
}

describe.skipIf(!testDatabaseUrl)('the custom statuses migration', () => {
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
    oldFolder = await foldersUpTo(BEFORE_STATUSES);
  });

  afterAll(async () => {
    if (oldFolder) await rm(oldFolder, { recursive: true, force: true });
    const handle = admin();
    await handle.db.execute(sql.raw(`drop database if exists ${DATABASE} with (force)`));
    await handle.close();
  });

  test('seeds every project with the defaults and maps each old status to its category', async () => {
    const handle = connect(url, { max: 1 });
    try {
      await migrate(handle.db, { migrationsFolder: oldFolder });
      const [one, two] = await handle.db.execute<{ id: string }>(sql`
        insert into projects (key, name) values ('ONE', 'One'), ('TWO', 'Two') returning id`);
      const old = ['triage', 'backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'];
      for (const project of [one, two]) {
        for (const [i, status] of old.entries()) {
          await handle.db.execute(sql`
            insert into issues (project_id, number, title, status, source)
            values (${project?.id}, ${i + 1}, ${status}, ${status}::issue_status, 'web')`);
        }
      }

      await migrate(handle.db, { migrationsFolder });

      const statuses = await handle.db.execute<{ project: string; name: string; category: string }>(
        sql`select p.key as project, s.name, s.category from project_statuses s
            join projects p on p.id = s.project_id order by p.key, s.category`,
      );
      const defaults: [string, string][] = [
        ['Triage', 'triage'],
        ['Backlog', 'backlog'],
        ['Todo', 'unstarted'],
        ['In progress', 'started'],
        ['In review', 'review'],
        ['Done', 'completed'],
        ['Canceled', 'canceled'],
      ];
      expect(statuses.map((s) => [s.project, s.name, s.category])).toEqual([
        ...defaults.map(([name, category]) => ['ONE', name, category]),
        ...defaults.map(([name, category]) => ['TWO', name, category]),
      ]);

      const issues = await handle.db.execute<{ project: string; title: string; name: string }>(
        sql`select p.key as project, i.title, s.name from issues i
            join project_statuses s on s.id = i.status_id and s.project_id = i.project_id
            join projects p on p.id = i.project_id order by p.key, i.number`,
      );
      const mapped = old.map((title, i): [string, string] => [title, defaults[i]?.[0] ?? '']);
      expect(issues.map((i) => [i.project, i.title, i.name])).toEqual([
        ...mapped.map(([title, name]) => ['ONE', title, name]),
        ...mapped.map(([title, name]) => ['TWO', title, name]),
      ]);

      const [column] = await handle.db.execute<{ exists: boolean }>(sql`
        select exists (select 1 from information_schema.columns
          where table_name = 'issues' and column_name = 'status') as exists`);
      expect(column?.exists).toBe(false);
    } finally {
      await handle.close();
    }
  });
});
