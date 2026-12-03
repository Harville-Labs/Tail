import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { connect, createRateLimiter } from '@tail/server';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import {
  createIntakeLimits,
  INTAKE_BODY_LIMIT,
  type IntakeDeps,
  type IntakeLimits,
  intakePreflight,
  intakeSubmit,
  renderIntakeBody,
} from './intake.ts';
import { ErrorBody } from './schemas.ts';
import { apiRequest, type Call, documented } from './testing.ts';

const SHOP = 'https://shop.example.com';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const label = await services.labels.create(owner, project.id, { name: 'from-site' });
  const key = await services.intakeKeys.create(owner, project.id, {
    name: 'Site',
    allowedOrigins: [SHOP],
    defaultLabelIds: [label.id],
  });
  return { owner, project, publicKey: key.publicKey };
}

describe('renderIntakeBody', () => {
  test('appends meta as a table, escaping pipes and folding newlines', () => {
    expect(renderIntakeBody('It broke.', { page: '/a|b', note: 'two\nlines', n: 3 })).toBe(
      'It broke.\n\n| Field | Value |\n| --- | --- |\n| page | /a\\|b |\n| note | two lines |\n| n | 3 |',
    );
  });

  test('leaves the body alone when there is no meta', () => {
    expect(renderIntakeBody('Just text.', {})).toBe('Just text.');
  });
});

describe.skipIf(!testDatabaseUrl)('POST /api/v1/intake', () => {
  const t = useTestDatabase();
  let limits: IntakeLimits;
  let now = 0;
  const submit = (call: Call) =>
    intakeSubmit(apiRequest({ method: 'POST', path: '/api/v1/intake', ...call }), {
      services: t().services,
      limits,
    });
  const preflight = (origin: string) =>
    intakePreflight(
      apiRequest({
        method: 'OPTIONS',
        path: '/api/v1/intake',
        headers: { origin, 'access-control-request-method': 'POST' },
      }),
      { services: t().services, limits },
    );
  const feedback = { title: 'Checkout button', body: 'It does nothing.' };

  beforeEach(() => {
    now = 0;
    limits = createIntakeLimits(createRateLimiter(t().db, () => now));
  });

  test('creates a feedback issue in triage, with meta and the key’s labels', async () => {
    const env = t();
    const { owner, project, publicKey } = await setup(env);
    const response = await submit({
      headers: { origin: SHOP, 'x-tail-intake-key': publicKey },
      body: { ...feedback, email: 'ada@example.com', meta: { page: '/cart', build: 42 } },
    });
    expect(response.status).toBe(201);
    expect(response.headers.get('access-control-allow-origin')).toBe(SHOP);
    expect(await response.json()).toEqual({ received: true });

    const { issues } = await env.services.issues.list(owner, project.id);
    const [issue] = issues;
    expect(issue?.status.name).toBe('Triage');
    expect(issue?.type).toBe('feedback');
    expect(issue?.source).toBe('intake');
    expect(issue?.reporterEmail).toBe('ada@example.com');
    expect(issue?.labels.map((l) => l.name)).toEqual(['from-site']);
    expect(issue?.body).toContain('| page | /cart |');
    expect(issue?.intakeMeta).toEqual([
      { name: 'page', value: '/cart' },
      { name: 'build', value: 42 },
    ]);
  });

  test('an unlisted origin is refused without CORS headers and creates nothing', async () => {
    const env = t();
    const { owner, project, publicKey } = await setup(env);
    const response = await submit({
      headers: { origin: 'https://evil.example.com', 'x-tail-intake-key': publicKey },
      body: feedback,
    });
    expect(response.status).toBe(403);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect((await env.services.issues.list(owner, project.id)).issues).toEqual([]);
  });

  test('the key may come in the body, and a server-side post needs no origin', async () => {
    const { publicKey } = await setup(t());
    const response = await submit({ body: { ...feedback, key: publicKey } });
    expect(response.status).toBe(201);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  test('an unknown key is refused', async () => {
    await setup(t());
    const response = await submit({ body: { ...feedback, key: 'tail_pk_nope' } });
    expect(response.status).toBe(401);
    expect((await documented(response, ErrorBody)).error.code).toBe('unauthorized');
  });

  test('a body over 16 KiB is refused before it is parsed, declared or streamed', async () => {
    const { publicKey } = await setup(t());
    const big = `{"title":"x","body":"${'a'.repeat(INTAKE_BODY_LIMIT)}"}`;
    const declared = await submit({ headers: { 'x-tail-intake-key': publicKey }, body: big });
    expect(declared.status).toBe(413);

    const chunk = new TextEncoder().encode('a'.repeat(4096));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 64) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const req = apiRequest({ method: 'POST', path: '/api/v1/intake' });
    const request = new Request(req.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tail-intake-key': publicKey },
      body: stream,
    });
    const streamed = await intakeSubmit({ ...req, request }, { services: t().services, limits });
    expect(streamed.status).toBe(413);
    expect(sent).toBeLessThan(10);
  });

  test('preflight is answered only for an origin an active key allows', async () => {
    await setup(t());
    const allowed = await preflight(SHOP);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(SHOP);
    expect(allowed.headers.get('access-control-allow-headers')).toContain('x-tail-intake-key');
    const refused = await preflight('https://evil.example.com');
    expect(refused.status).toBe(403);
    expect(refused.headers.get('access-control-allow-origin')).toBeNull();
  });

  test('submissions are rate-limited per client address and per key', async () => {
    const { publicKey } = await setup(t());
    const from = (clientAddress: string) =>
      submit({ clientAddress, headers: { 'x-tail-intake-key': publicKey }, body: feedback });

    for (let i = 0; i < 10; i += 1) expect((await from('203.0.113.1')).status).toBe(201);
    const blocked = await from('203.0.113.1');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    now += 60_000;
    expect((await from('203.0.113.1')).status).toBe(201);

    for (let i = 0; i < 59; i += 1) expect((await from(`198.51.100.${i}`)).status).toBe(201);
    expect((await from('198.51.100.200')).status).toBe(429);
  });

  test('two web replicas share one budget per client address', async () => {
    if (!testDatabaseUrl) return;
    const { publicKey } = await setup(t());
    const other = connect(testDatabaseUrl, { max: 2 });
    try {
      const replicas = [t().db, other.db].map((db) => ({
        services: t().services,
        limits: createIntakeLimits(createRateLimiter(db, () => now)),
      }));
      const statuses = [];
      for (let i = 0; i < 12; i += 1) {
        const response = await intakeSubmit(
          apiRequest({
            method: 'POST',
            path: '/api/v1/intake',
            clientAddress: '203.0.113.9',
            headers: { 'x-tail-intake-key': publicKey },
            body: feedback,
          }),
          replicas[i % 2] as IntakeDeps,
        );
        statuses.push(response.status);
      }
      expect(statuses).toEqual([...Array(10).fill(201), 429, 429]);
    } finally {
      await other.close();
    }
  });

  test('the reporter’s email is never logged', async () => {
    const { publicKey } = await setup(t());
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      spyOn(console, level),
    );
    try {
      for (const body of [
        { ...feedback, email: 'grace@example.com' },
        { ...feedback, email: 'grace@example.com', title: '' },
      ]) {
        await submit({ headers: { 'x-tail-intake-key': publicKey }, body });
      }
      const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
      expect(logged).not.toContain('grace@example.com');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
