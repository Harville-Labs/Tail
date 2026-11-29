import { describe, expect, test } from 'bun:test';
import { testDatabaseUrl } from '../testing.ts';
import { connect } from './client.ts';
import { migrateDatabase, schemaReady } from './migrate.ts';

describe.skipIf(!testDatabaseUrl)('schemaReady', () => {
  test('is false on an empty database and true once migrations ran', async () => {
    if (!testDatabaseUrl) return;
    const name = `tail_schema_ready_${process.pid}`;
    const admin = connect(testDatabaseUrl, { max: 1 });
    await admin.db.execute(`drop database if exists ${name}`);
    await admin.db.execute(`create database ${name}`);
    const url = new URL(testDatabaseUrl);
    url.pathname = `/${name}`;
    const fresh = connect(url.toString(), { max: 1 });
    try {
      expect(await schemaReady(fresh.db)).toBe(false);
      await migrateDatabase(fresh.db);
      expect(await schemaReady(fresh.db)).toBe(true);
    } finally {
      await fresh.close();
      await admin.db.execute(`drop database ${name}`);
      await admin.close();
    }
  });
});
