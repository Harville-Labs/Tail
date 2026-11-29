import { z } from 'zod';
import { filterProblems, filtersToSearch, parseFilters } from './issue-query.ts';

/** The pages a saved view belongs to. A My issues view spans projects; the others have one. */
export const VIEW_PAGES = ['list', 'board', 'my-issues'] as const;
export const ViewPage = z.enum(VIEW_PAGES);
export type ViewPage = z.infer<typeof ViewPage>;

export const ViewName = z.string().trim().min(1, 'A view needs a name.').max(80);

/** The URL parameter naming the active view. It is never part of a view's own query. */
export const VIEW_PARAM = 'view';

const MAX_QUERY = 2000;

function paramsOf(query: string): URLSearchParams {
  const params = new URLSearchParams(query.trim().replace(/^\?/, ''));
  params.delete(VIEW_PARAM);
  return params;
}

/**
 * The query string a view stores, checked against the filter parser: a value the filters would
 * drop is refused, while parameters they don't own are kept as they are, so a filter added in a
 * later version still works in a view saved before or after it.
 */
export function viewQuery(
  query: string,
): { ok: true; query: string } | { ok: false; problems: string[] } {
  const params = paramsOf(query);
  const text = params.toString();
  if (text.length > MAX_QUERY) {
    return { ok: false, problems: [`A view's filters are at most ${MAX_QUERY} characters.`] };
  }
  const problems = filterProblems(params);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, query: text };
}

/** A query in one spelling: known filters in a fixed order, then other parameters sorted. */
export function canonicalQuery(query: string): string {
  const params = paramsOf(query);
  const others = new URLSearchParams([...params].sort(([a], [b]) => a.localeCompare(b)));
  return filtersToSearch(parseFilters(params), others).replace(/^\?/, '');
}

/** Whether the page's current query differs from the active view's saved one. */
export function viewModified(saved: string, current: string): boolean {
  return canonicalQuery(saved) !== canonicalQuery(current);
}

/** The search string that opens a view: its query plus the parameter that marks it active. */
export function viewSearch(view: { id: string; query: string }): string {
  const params = paramsOf(view.query);
  params.set(VIEW_PARAM, view.id);
  return `?${params.toString()}`;
}
