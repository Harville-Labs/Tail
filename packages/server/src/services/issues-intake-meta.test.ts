import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { InvalidInputError } from './errors.ts';

describe.skipIf(!testDatabaseUrl)('intake meta on issues', () => {
  const t = useTestDatabase();

  async function setup() {
    const { db, services } = t();
    const owner = await createUser(db);
    const project = await services.projects.create(owner, { key: 'SHOP', name: 'Shop' });
    const key = await services.intakeKeys.create(owner, project.id, {
      name: 'Site',
      allowedOrigins: ['https://shop.example.com'],
    });
    const intake = await services.intakeKeys.resolve(key.publicKey);
    if (!intake) throw new Error('The intake key did not resolve.');
    return { owner, project, services, intake };
  }

  test('an intake submission keeps its meta on the issue', async () => {
    const { owner, services, project, intake } = await setup();

    const created = await services.issues.create(intake.actor, project.id, {
      title: 'Checkout is slow',
      body: 'It takes ages.',
      intakeMeta: { page: '/checkout', verified: 'no', recentPages: null },
    });

    const view = await services.issues.get(owner, created.id);
    expect(view.intakeMeta).toEqual([
      { name: 'page', value: '/checkout' },
      { name: 'verified', value: 'no' },
      { name: 'recentPages', value: null },
    ]);
  });

  test('meta keeps the order the form sent, which a jsonb object would not', async () => {
    const { owner, services, project, intake } = await setup();

    const created = await services.issues.create(intake.actor, project.id, {
      title: 'Ordered',
      intakeMeta: { page: '/checkout', signedIn: true, app: 'web', v: 3 },
    });

    const view = await services.issues.get(owner, created.id);
    expect(view.intakeMeta?.map((entry) => entry.name)).toEqual(['page', 'signedIn', 'app', 'v']);
  });

  test('empty meta is stored as none', async () => {
    const { owner, services, project, intake } = await setup();

    const created = await services.issues.create(intake.actor, project.id, {
      title: 'No meta',
      intakeMeta: {},
    });

    expect((await services.issues.get(owner, created.id)).intakeMeta).toBeNull();
  });

  test('an issue without meta has none', async () => {
    const { owner, project, services } = await setup();

    const created = await services.issues.create(owner, project.id, { title: 'Plain issue' });

    const view = await services.issues.get(owner, created.id);
    expect(view.intakeMeta).toBeNull();
  });

  test('only the intake endpoint may set meta', async () => {
    const { owner, project, services } = await setup();

    await expect(
      services.issues.create(owner, project.id, { title: 'Spoofed', intakeMeta: { page: '/' } }),
    ).rejects.toThrow(InvalidInputError);
  });
});
