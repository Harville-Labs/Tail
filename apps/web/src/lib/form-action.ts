/** A named form action that keeps the page's `next` parameter, so sign-in returns where it started. */
export function actionKeepingNext(
  action: string,
  url: { searchParams: { get(name: string): string | null } },
): string {
  const next = url.searchParams.get('next');
  return next ? `?/${action}&next=${encodeURIComponent(next)}` : `?/${action}`;
}
