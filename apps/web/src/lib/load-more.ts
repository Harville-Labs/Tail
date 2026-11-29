import { deserialize } from '$app/forms';

export type MoreResult<T, C = number> =
  | { kind: 'page'; issues: T[]; cursor: C | null }
  | { kind: 'failed'; message: string };

/** Posts to the page's `more` action for the issues after `cursor` that match `search`. */
export async function fetchMore<T, C extends string | number = number>(
  search: string,
  cursor: C,
): Promise<MoreResult<T, C>> {
  const body = new FormData();
  body.set('search', search);
  body.set('cursor', String(cursor));
  try {
    const response = await fetch('?/more', {
      method: 'POST',
      body,
      headers: { 'x-sveltekit-action': 'true' },
    });
    const result = deserialize(await response.text());
    if (result.type === 'success' && result.data) {
      return {
        kind: 'page',
        issues: result.data.issues as T[],
        cursor: result.data.cursor as C | null,
      };
    }
    const message =
      result.type === 'failure' ? String(result.data?.message) : 'Tail could not load more issues.';
    return { kind: 'failed', message };
  } catch {
    return { kind: 'failed', message: 'Tail could not be reached. Check your connection.' };
  }
}

/**
 * Fetches pages below `cursor` until at least `count` issues arrive or none are left, to show
 * again the pages a reader had loaded before the first page was refreshed.
 */
export async function fetchPages<T>(
  search: string,
  cursor: number | null,
  count: number,
): Promise<MoreResult<T>> {
  const issues: T[] = [];
  let next = cursor;
  while (next !== null && issues.length < count) {
    const page = await fetchMore<T>(search, next);
    if (page.kind === 'failed') return page;
    issues.push(...page.issues);
    next = page.cursor;
  }
  return { kind: 'page', issues, cursor: next };
}
