import { localPath } from '@tail/domain';

const FALLBACK = '/projects';

/** The check after sign-in, setup, or joining a project, which goes on to `next`. */
export const welcomePath = (next: string) => `/welcome?next=${encodeURIComponent(next)}`;

/** The link-your-accounts step, which Continue and Skip for now leave for `next`. */
export const welcomeStepPath = (next: string) =>
  `/welcome/accounts?next=${encodeURIComponent(next)}`;

/** Where the detour goes on to, from the `next` of a welcome URL. */
export const welcomeNext = (url: URL) => localPath(url.searchParams.get('next'), FALLBACK);

/** GitHub's return to a Tail path, marked as linked. */
export function linkedReturn(returnTo: string, origin: string): string {
  const back = new URL(localPath(returnTo, FALLBACK), origin);
  back.searchParams.set('linked', 'github');
  return back.pathname + back.search;
}
