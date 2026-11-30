import { fail, redirect } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import { welcomeNext, welcomePath } from '#lib/welcome.ts';
import { formText } from './guards.ts';
import { runtime } from './runtime.ts';

/**
 * Where a fresh sign-in lands: the welcome check, which asks to link accounts when that is due
 * and otherwise goes straight on to `next`.
 */
export function afterSignIn(url: URL): string {
  return welcomePath(welcomeNext(url));
}

type AuthValues = { email: string; name?: string };

/** Turns a better-auth error into a form failure; anything else is rethrown. */
export function authFailure(caught: unknown, values: AuthValues) {
  if (!(caught instanceof APIError)) throw caught;
  if (caught.body?.code === 'EMAIL_NOT_VERIFIED') {
    return fail(403, { message: 'Confirm your email first. We sent you a new link.', values });
  }
  return fail(caught.statusCode === 401 ? 401 : 400, { message: caught.message, values });
}

/** Runs a better-auth call from a form action and redirects on success. */
export async function authAction(url: URL, values: AuthValues, call: () => Promise<unknown>) {
  try {
    await call();
  } catch (caught) {
    return authFailure(caught, values);
  }
  redirect(303, afterSignIn(url));
}

/** Starts sign-in with the OIDC provider named in the form and sends the browser to it. */
export async function ssoAction(request: Request, url: URL) {
  const provider = formText(await request.formData(), 'provider');
  const { auth, services } = await runtime();
  if (!services.signInMethods.options().providers.some((known) => known.id === provider)) {
    return fail(400, {
      message: 'That sign-in provider is not configured.',
      values: { email: '', name: '' },
    });
  }
  const next = welcomeNext(url);
  const result = await auth.api.signInSocial({
    body: {
      provider,
      callbackURL: welcomePath(next),
      errorCallbackURL: `/sign-in?next=${encodeURIComponent(next)}`,
    },
    headers: request.headers,
  });
  if (!result.url) throw new Error(`better-auth returned no authorization URL for "${provider}".`);
  redirect(303, result.url, { external: true });
}

const SSO_ERRORS: Record<string, string> = {
  email_domain_not_allowed:
    'Your email domain is not allowed on this Tail instance. Ask an administrator for access.',
  email_not_verified:
    'Your identity provider has not verified your email address, so Tail cannot create your account.',
  account_not_linked:
    'An account with this email already exists. Sign in the way you did before; Tail links an SSO login only when both sides have verified the email.',
  signup_disabled: 'New accounts cannot be created with this provider.',
  access_denied: 'Sign-in was canceled at the identity provider.',
};

/** The message for an `?error=` code that better-auth adds when an SSO sign-in fails. */
export function ssoErrorMessage(url: URL): string | undefined {
  const code = url.searchParams.get('error');
  if (!code) return undefined;
  return SSO_ERRORS[code] ?? 'Sign-in with your identity provider failed. Try again.';
}
