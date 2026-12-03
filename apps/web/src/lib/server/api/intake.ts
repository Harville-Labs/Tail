import type { IntakeKeyId } from '@tail/domain';
import { CreateIssueInput, parseInput, type RateLimiter, type Services } from '@tail/server';
import { z } from 'zod';
import { ApiError, readJson, respond } from './http.ts';
import type { ApiRequest } from './resources.ts';

export const INTAKE_BODY_LIMIT = 16 * 1024;
export const INTAKE_KEY_HEADER = 'x-tail-intake-key';

const MetaValue = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);

export const IntakeBody = z
  .object({
    key: z.string().optional().meta({
      description: `The public intake key, if not sent in the \`X-Tail-Intake-Key\` header.`,
    }),
    title: CreateIssueInput.shape.title,
    body: z.string().trim().min(1).max(INTAKE_BODY_LIMIT),
    email: CreateIssueInput.shape.reporterEmail.meta({
      description: 'Where to reach the reporter. Shown only to people who may triage.',
    }),
    meta: z
      .record(z.string().trim().min(1).max(64), MetaValue)
      .refine((meta) => Object.keys(meta).length <= 20, 'meta may have at most 20 fields')
      .optional()
      .meta({
        description:
          'Up to 20 short fields, such as the page URL or app version. Shown as a table under the body, and as the first four fields of a Slack or Discord notification.',
      }),
  })
  .meta({ id: 'IntakeSubmission' });

export const IntakeReceipt = z.object({ received: z.literal(true) }).meta({ id: 'IntakeReceipt' });

/** Each takes one submission from its budget: 0 when allowed, or the seconds to wait. */
export type IntakeLimits = {
  ip(address: string): Promise<number>;
  key(id: IntakeKeyId): Promise<number>;
};

export function createIntakeLimits(limiter: RateLimiter): IntakeLimits {
  return {
    ip: (address) =>
      limiter.take(`intake:ip:${address}`, { capacity: 10, refillPerSecond: 10 / 60 }),
    key: (id) => limiter.take(`intake:key:${id}`, { capacity: 60, refillPerSecond: 1 }),
  };
}

export type IntakeDeps = { services: Services; limits: IntakeLimits };

function cell(value: z.infer<typeof MetaValue>): string {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\s*[\r\n]+\s*/g, ' ');
}

/** The issue body: the reporter's text, then `meta` as a two-column Markdown table. */
export function renderIntakeBody(body: string, meta: Record<string, z.infer<typeof MetaValue>>) {
  const rows = Object.entries(meta).map(([name, value]) => `| ${cell(name)} | ${cell(value)} |`);
  if (rows.length === 0) return body;
  return `${body}\n\n| Field | Value |\n| --- | --- |\n${rows.join('\n')}`;
}

function corsHeaders(origin: string): Record<string, string> {
  return { 'access-control-allow-origin': origin, vary: 'Origin' };
}

function limited(seconds: number, message: string): ApiError {
  return new ApiError(429, 'rate_limited', message, { 'retry-after': String(seconds) });
}

/** Answers a CORS preflight. It carries no key, so any active key's allowed origin qualifies. */
export async function intakePreflight(req: ApiRequest, { services }: IntakeDeps) {
  const origin = req.request.headers.get('origin');
  if (!origin || !(await services.intakeKeys.allowsOrigin(origin))) {
    return new Response(null, { status: 403, headers: { vary: 'Origin' } });
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders(origin),
      'access-control-allow-methods': 'POST',
      'access-control-allow-headers': `content-type, ${INTAKE_KEY_HEADER}`,
      'access-control-max-age': '600',
    },
  });
}

export async function intakeSubmit(req: ApiRequest, deps: IntakeDeps): Promise<Response> {
  const { request } = req;
  const origin = request.headers.get('origin');
  let cors: Record<string, string> = {};
  return respond(async () => {
    const wait = await deps.limits.ip(req.clientAddress);
    if (wait > 0) throw limited(wait, 'Too many submissions from this address. Try again later.');

    const raw = await readJson(request, INTAKE_BODY_LIMIT);
    const data = parseInput(IntakeBody, raw);
    const key = request.headers.get(INTAKE_KEY_HEADER) ?? data.key;
    const resolved = key ? await deps.services.intakeKeys.resolve(key) : null;
    if (!resolved) {
      throw new ApiError(
        401,
        'unauthorized',
        `Send a valid intake key (tail_pk_...) in the ${INTAKE_KEY_HEADER} header or the key field.`,
      );
    }
    if (origin !== null && !resolved.allowedOrigins.includes(origin)) {
      throw new ApiError(403, 'forbidden', 'This intake key does not allow this origin.');
    }
    if (origin !== null) cors = corsHeaders(origin);

    const keyWait = await deps.limits.key(resolved.actor.intakeKeyId);
    if (keyWait > 0)
      throw limited(keyWait, 'This form is getting too many submissions. Try later.');

    await deps.services.issues.create(resolved.actor, resolved.actor.projectId, {
      title: data.title,
      body: renderIntakeBody(data.body, data.meta ?? {}),
      ...(data.email !== undefined && { reporterEmail: data.email }),
      ...(data.meta !== undefined && { intakeMeta: data.meta }),
    });
    return Response.json({ received: true }, { status: 201 });
  }).then((response) => {
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  });
}
