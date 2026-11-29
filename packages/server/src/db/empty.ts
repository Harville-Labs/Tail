import { sql } from 'drizzle-orm';
import type { Database } from './client.ts';

/** Truncates every table in the public schema. Test databases only. */
export async function emptyDatabase(db: Database): Promise<void> {
  await db.execute(sql`
    do $$ declare t text;
    begin
      select string_agg(format('%I', tablename), ', ') into t
      from pg_tables where schemaname = 'public';
      execute 'truncate ' || t || ' cascade';
    end $$
  `);
}
