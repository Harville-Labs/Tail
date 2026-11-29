import { describe, expect, test } from 'bun:test';
import { createServices } from '@tail/server';
import {
  createUser,
  seedReportHistory,
  testDatabaseUrl,
  useTestDatabase,
} from '@tail/server/testing';
import {
  BurndownReport,
  CycleTimeReport,
  FlowReport,
  IntakeReport,
  MilestoneReport,
  ThroughputReport,
} from './report-schemas.ts';
import { getReport } from './resources.ts';
import { caller, documented } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('REST API v1 reports', () => {
  const t = useTestDatabase();

  async function setup() {
    const env = t();
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    const { now } = await seedReportHistory(env, owner, project.id, '2026-11-02');
    const { token } = await env.services.apiTokens.create(owner, { name: 'ro', scopes: ['read'] });
    const call = caller(() => createServices({ ...env, now: () => now }));
    const get = (report: string, query = '') =>
      call(getReport, {
        token,
        params: { key: 'TAIL', report },
        path: `/api/v1/projects/TAIL/reports/${report}${query}`,
      });
    return { get, call };
  }

  test('every report returns its documented series, units, and summary', async () => {
    const { get } = await setup();
    const range = '?from=2026-11-02&to=2026-11-18';
    const burndown = await documented(await get('burndown', '?cycle=1'), BurndownReport);
    expect(burndown.summary).toBe(
      'Cycle 1 finished 1 of 3 issues (33%); 2 carried over; median cycle time 1 day.',
    );
    const milestone = await documented(
      await get('milestone', '?milestone=Launch&unit=points'),
      MilestoneReport,
    );
    expect(milestone.units).toEqual({ scope: 'points', done: 'points' });
    const throughput = await documented(await get('throughput', range), ThroughputReport);
    expect(throughput.weeks.map((w) => w.total)).toEqual([1, 2, 1]);
    const bugs = await documented(await get('throughput', `${range}&type=bug`), ThroughputReport);
    expect(bugs.filters.type).toBe('bug');
    expect(bugs.weeks.map((w) => w.total)).toEqual([1, 0, 1]);
    const times = await documented(await get('cycle-time', range), CycleTimeReport);
    expect(times.cycle.median).toBe(2);
    const flow = await documented(await get('flow', range), FlowReport);
    expect(flow.days).toHaveLength(17);
    const intake = await documented(await get('intake', range), IntakeReport);
    expect(intake.waitingNow).toBe(1);
  });

  test('an unknown report is 404 and a bad query is 422 naming the field', async () => {
    const { get } = await setup();
    const unknown = await get('velocity');
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { error: { message: string } }).error.message).toBe(
      'No report named "velocity". Reports: burndown, milestone, throughput, cycle-time, flow, intake.',
    );
    const bad = await get('flow', '?from=yesterday');
    expect(bad.status).toBe(422);
    expect(JSON.stringify(await bad.json())).toContain('from');
    expect((await get('burndown', '?label=ui')).status).toBe(422);
  });
});
