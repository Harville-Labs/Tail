import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { getConfig } from '../config.ts';
import { connect, type Database } from './client.ts';

export const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export async function migrateDatabase(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder });
}

if (import.meta.main) {
  const handle = connect(getConfig().databaseUrl, { max: 1 });
  try {
    await migrateDatabase(handle.db);
  } finally {
    await handle.close();
  }
}
