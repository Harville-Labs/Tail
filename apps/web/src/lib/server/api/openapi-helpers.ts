import type { z } from 'zod';
import { ErrorBody } from './schemas.ts';

const ERRORS = {
  '400': 'The body is not valid JSON.',
  '401': 'The token is missing, unknown, expired, or revoked.',
  '403': 'Your role or the token’s scopes do not allow this.',
  '404': 'Not found, or you have no access to the project.',
  '409':
    'The issue changed since you read it, the project is archived, or a milestone with that title exists.',
  '413': 'The body is too large, or the file is over ATTACHMENT_MAX_BYTES.',
  '415': 'The body is not application/json.',
  '422': 'The input is invalid; `error.issues` says which fields.',
  '429': 'Too many requests; wait for `Retry-After` seconds.',
} as const;

export type ErrorStatus = keyof typeof ERRORS;

export function errors(...statuses: ErrorStatus[]) {
  return Object.fromEntries(
    statuses.map((status) => [
      status,
      { description: ERRORS[status], content: { 'application/json': { schema: ErrorBody } } },
    ]),
  );
}

export function ok(schema: z.ZodType, description = 'OK', status = '200') {
  return { [status]: { description, content: { 'application/json': { schema } } } };
}

export function body(schema: z.ZodType) {
  return { required: true, content: { 'application/json': { schema } } };
}

export const READ = ['401', '403', '404'] as const satisfies ErrorStatus[];
export const WRITE = [
  '400',
  '401',
  '403',
  '404',
  '409',
  '413',
  '415',
  '422',
] as const satisfies ErrorStatus[];
