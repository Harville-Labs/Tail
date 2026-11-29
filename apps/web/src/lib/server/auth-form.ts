import { fail, redirect } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';

export function safeNext(url: URL): string {
  const next = url.searchParams.get('next') ?? '';
  return next.startsWith('/') && !next.startsWith('//') ? next : '/projects';
}

/** Runs a better-auth call from a form action and redirects on success. */
export async function authAction(
  url: URL,
  values: { email: string; name?: string },
  call: () => Promise<unknown>,
) {
  try {
    await call();
  } catch (caught) {
    if (caught instanceof APIError) {
      return fail(caught.statusCode === 401 ? 401 : 400, { message: caught.message, values });
    }
    throw caught;
  }
  redirect(303, safeNext(url));
}
