/**
 * How wide a page's content may grow. Pages that lay out many issues (lists, the board, reports)
 * use the whole window; pages people read or fill in keep a readable width.
 */
export type PageWidth = 'full' | 'reading';

const FULL_WIDTH_ROUTES = new Set([
  '/projects',
  '/projects/[key]',
  '/projects/[key]/board',
  '/projects/[key]/triage',
  '/projects/[key]/milestones',
  '/projects/[key]/milestones/[id]',
  '/projects/[key]/cycles',
  '/projects/[key]/cycles/[number]',
  '/projects/[key]/reports',
  '/projects/[key]/reports/[report]',
  '/my-issues/[[view]]',
  '/inbox',
]);

export function pageWidth(routeId: string | null): PageWidth {
  return routeId !== null && FULL_WIDTH_ROUTES.has(routeId) ? 'full' : 'reading';
}
