import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { getConfig } from '../config.ts';
import { connect, type Database } from './client.ts';

export const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export async function migrateDatabase(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder });
}

/**
 * True once migrations have been applied. The migrator applies every pending migration in one
 * transaction, so one recorded migration means the whole schema is there.
 */
export async function schemaReady(db: Database): Promise<boolean> {
  const [table] = await db.execute<{ exists: boolean }>(
    sql`select to_regclass('drizzle.__drizzle_migrations') is not null as exists`,
  );
  if (!table?.exists) return false;
  const [row] = await db.execute<{ applied: boolean }>(
    sql`select exists (select 1 from drizzle.__drizzle_migrations) as applied`,
  );
  return row?.applied ?? false;
}

if (import.meta.main) {
  const handle = connect(getConfig().databaseUrl, { max: 1 });
  try {
    await migrateDatabase(handle.db);
  } finally {
    await handle.close();
  }
}
