import type { Actor, Source } from '@tail/domain';
import { eq } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { integrations } from '../db/schema/index.ts';
import { NotFoundError } from './errors.ts';

export async function sourceFor(db: Executor, actor: Actor): Promise<Source> {
  switch (actor.kind) {
    case 'user':
      return actor.via;
    case 'intake':
      return 'intake';
    case 'sync': {
      const [row] = await db
        .select({ provider: integrations.provider })
        .from(integrations)
        .where(eq(integrations.id, actor.integrationId));
      if (!row) throw new NotFoundError('Integration not found.');
      return row.provider;
    }
    default: {
      const _exhaustive: never = actor;
      throw new Error(`Unhandled actor ${JSON.stringify(_exhaustive)}`);
    }
  }
}
