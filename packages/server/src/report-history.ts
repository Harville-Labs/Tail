import { addDays, type ProjectId, type UserActor } from '@tail/domain';
import { gte, sql } from 'drizzle-orm';
import { issueEvents, issues, milestones } from './db/schema/index.ts';
import type { ServiceContext } from './services/context.ts';
import { createServices } from './services/index.ts';

/**
 * Plays three weeks of a project's life through the services, with a clock that starts on
 * `start` (a Monday): one-week cycles, a milestone, issues moving through every category, and
 * feedback from an intake form. Rows the services stamp with the database's clock are moved to
 * the scripted time, so reports read the history as if it had happened then. Report tests and
 * the browser walkthrough both use it; the expected numbers are in `reports.test.ts`.
 */
export async function seedReportHistory(
  deps: Omit<ServiceContext, 'now'>,
  owner: UserActor,
  projectId: ProjectId,
  start: string,
): Promise<{ now: Date }> {
  const clock = { now: new Date(`${start}T09:00:00Z`) };
  const services = createServices({ ...deps, now: () => clock.now });
  const { db } = deps;

  /** Runs `work` at `day` days after `start`, at `time` UTC, and stamps what it wrote. */
  async function at<T>(day: number, time: string, work: () => Promise<T>): Promise<T> {
    clock.now = new Date(`${addDays(start, day)}T${time}:00Z`);
    const [mark] = await db.execute<{ at: string }>(sql`select clock_timestamp()::text as at`);
    const since = new Date(mark?.at ?? 0);
    const result = await work();
    await db
      .update(issueEvents)
      .set({ createdAt: clock.now })
      .where(gte(issueEvents.createdAt, since));
    await db.update(issues).set({ createdAt: clock.now }).where(gte(issues.createdAt, since));
    await db
      .update(milestones)
      .set({ createdAt: clock.now })
      .where(gte(milestones.createdAt, since));
    return result;
  }

  const move = (key: string, status: string) => async () => {
    const issue = await services.issues.getByKey(owner, key);
    await services.issues.update(owner, issue.id, { version: issue.version, status });
  };
  const tick = (day: number) => at(day, '23:30', () => services.cycles.tick());

  const { key } = await services.projects.get(owner, projectId);
  const ui = await services.labels.create(owner, projectId, { name: 'ui' });
  const form = await services.intakeKeys.create(owner, projectId, { name: 'Website' });
  const intake = await services.intakeKeys.resolve(form.publicKey);
  if (!intake) throw new Error('The intake key did not resolve.');

  await at(0, '09:00', async () => {
    await services.cycles.updateSettings(owner, projectId, {
      enabled: true,
      lengthWeeks: 1,
      startWeekday: 1,
      upcoming: 1,
    });
    await services.milestones.create(owner, projectId, {
      title: 'Launch',
      dueDate: addDays(start, 18),
    });
  });
  const create = (title: string, type: 'bug' | 'feature' | 'task', more: object = {}) =>
    services.issues.create(owner, projectId, { title, type, cycle: 'current', ...more });
  await at(0, '10:00', async () => {
    await create('Crash on save', 'bug', { estimate: 3, milestone: 'Launch' });
    await create('Dark mode', 'feature', { estimate: 5, milestone: 'Launch', labelIds: [ui.id] });
    await create('Update docs', 'task', { estimate: 2 });
  });
  await at(0, '11:00', () => services.issues.create(intake.actor, projectId, { title: 'Love it' }));
  await tick(0);
  await at(1, '10:00', async () => {
    await move(`${key}-1`, 'In progress')();
    await move(`${key}-2`, 'Todo')();
  });
  await tick(1);
  await at(2, '10:00', async () => {
    await move(`${key}-1`, 'Done')();
    await move(`${key}-4`, 'Backlog')();
  });
  await tick(2);
  await at(3, '10:00', move(`${key}-3`, 'In progress'));
  await tick(3);
  await at(4, '10:00', move(`${key}-3`, 'In review'));
  for (const day of [4, 5, 6]) await tick(day);
  await at(7, '00:07', () => services.cycles.tick());
  await at(8, '10:00', async () => {
    await move(`${key}-3`, 'Done')();
    await move(`${key}-2`, 'In progress')();
    await create('Slow search', 'bug');
  });
  await tick(8);
  await at(9, '10:00', () =>
    services.issues.create(intake.actor, projectId, { title: 'Export to CSV' }),
  );
  await tick(9);
  await at(10, '10:00', move(`${key}-2`, 'Done'));
  for (const day of [10, 11, 12, 13]) await tick(day);
  await at(14, '00:07', () => services.cycles.tick());
  await at(14, '10:00', move(`${key}-5`, 'Done'));
  for (const day of [14, 15]) await tick(day);
  clock.now = new Date(`${addDays(start, 16)}T12:00:00Z`);
  await services.cycles.tick();
  return { now: clock.now };
}
