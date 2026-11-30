import { type ActionFailure, error, fail, redirect } from '@sveltejs/kit';
import type { UserActor } from '@tail/domain';
import { ServiceError } from '@tail/server';

export function requireSession(locals: App.Locals, url: URL): UserActor {
  if (!locals.session) {
    redirect(303, `/sign-in?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  return locals.session.actor;
}

const STATUS = {
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  invalid: 400,
  payload_too_large: 413,
  rate_limited: 429,
} as const;

/** Turns a service error into the matching HTTP error page; anything else is rethrown. */
export function asHttpError(caught: unknown): never {
  if (caught instanceof ServiceError) error(STATUS[caught.code], caught.message);
  throw caught;
}

export async function orHttpError<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (caught) {
    asHttpError(caught);
  }
}

/** Turns a service error into a form failure the page shows next to the form. */
export function failAction<V extends Record<string, string>>(
  caught: unknown,
  values: V,
): ActionFailure<{ message: string; values: V }> {
  if (caught instanceof ServiceError) {
    return fail(STATUS[caught.code], { message: caught.message, values });
  }
  throw caught;
}

export function formText(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
}
