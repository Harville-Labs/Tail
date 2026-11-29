/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServices } from '@tail/server';
import {
  createUser,
  seedReportHistory,
  testDatabaseUrl,
  useTestDatabase,
} from '@tail/server/testing';
import { handleMcpRequest } from './handler.ts';

type Result = Awaited<ReturnType<Client['callTool']>>;
const text = (result: Result) => (result.content as { text: string }[])[0]?.text ?? '';

describe.skipIf(!testDatabaseUrl)('get_report', () => {
  const t = useTestDatabase();

  async function connect() {
    const env = t();
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    const { now } = await seedReportHistory(env, owner, project.id, '2026-11-02');
    const services = createServices({ ...env, now: () => now });
    const { token } = await services.apiTokens.create(owner, { name: 'mcp', scopes: ['read'] });
    const transport = new StreamableHTTPClientTransport(new URL('http://tail.test/mcp'), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: (input, init) => handleMcpRequest(new Request(input, init), services),
    });
    const client = new Client({ name: 'tail-test', version: '0.0.0' });
    await client.connect(transport);
    return client;
  }

  test('answers how the last cycle went with a summary, the numbers, and units', async () => {
    const client = await connect();
    const result = await client.callTool({
      name: 'get_report',
      arguments: { project: 'TAIL', report: 'burndown', cycle: 1 },
    });
    const lines = text(result).split('\n');
    expect(lines.slice(0, 3)).toEqual([
      'Cycle burndown for TAIL',
      '',
      'Cycle 1 finished 1 of 3 issues (33%); 2 carried over; median cycle time 1 day.',
    ]);
    expect(lines).toContain('2026-11-04 | 3 | 1 | 2 | 2');
    expect(result.structuredContent).toMatchObject({
      report: 'burndown',
      units: { remaining: 'issues' },
      stats: { carriedOver: { issues: 2 } },
    });
  });

  test('takes filters the way the other tools do, and says what is wrong', async () => {
    const client = await connect();
    const mine = await client.callTool({
      name: 'get_report',
      arguments: { project: 'TAIL', report: 'throughput', from: '2026-11-02', assignee: 'me' },
    });
    expect(text(mine)).toContain('No issues were completed from Nov 2, 2026 to Nov 18, 2026.');
    const bad = await client.callTool({
      name: 'get_report',
      arguments: { project: 'TAIL', report: 'milestone', milestone: 'Beta' },
    });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toBe(
      'Invalid input: No milestone "Beta" in this project. Milestones: Launch.',
    );
  });
});
