import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';

/**
 * Makes the earliest user an instance admin when no admin exists yet. Ids are UUIDv7, so the
 * lowest id is the first sign-up; concurrent sign-ups all pick the same row, so this is safe to
 * run after every sign-up.
 */
export async function promoteFirstUser(db: Database): Promise<void> {
  await db.execute(sql`
    update "user" set instance_role = 'admin'
    where id = (select id from "user" order by id limit 1)
      and not exists (select 1 from "user" where instance_role = 'admin')
  `);
}
