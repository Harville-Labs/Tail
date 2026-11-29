/**
 * Which issues of a list are selected for a bulk action. `allMatching` means every issue the
 * filters match, across pages, which the server resolves from the filter query.
 */
export type Selection = {
  ids: ReadonlySet<string>;
  /** Where a shift-click or shift+x range starts: the last row toggled on its own. */
  anchor: string | null;
  allMatching: boolean;
};

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null, allMatching: false };

export function toggleOne(selection: Selection, id: string): Selection {
  const ids = new Set(selection.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: id, allMatching: false };
}

/** Selects every row from the anchor to `id`, in list order, keeping what was selected. */
export function extendTo(selection: Selection, order: readonly string[], id: string): Selection {
  const from = selection.anchor === null ? -1 : order.indexOf(selection.anchor);
  const to = order.indexOf(id);
  if (from === -1 || to === -1) return toggleOne(selection, id);
  const [start, end] = from < to ? [from, to] : [to, from];
  const ids = new Set(selection.ids);
  for (const rowId of order.slice(start, end + 1)) ids.add(rowId);
  return { ids, anchor: selection.anchor, allMatching: false };
}

export function selectLoaded(order: readonly string[]): Selection {
  return { ids: new Set(order), anchor: order.at(-1) ?? null, allMatching: false };
}

export function selectAllMatching(order: readonly string[]): Selection {
  return { ...selectLoaded(order), allMatching: true };
}

/** Drops ids no longer on the page, as after a bulk delete or a live update. */
export function keepLoaded(selection: Selection, order: readonly string[]): Selection {
  const loaded = new Set(order);
  const ids = new Set([...selection.ids].filter((id) => loaded.has(id)));
  if (ids.size === selection.ids.size) return selection;
  return { ...selection, ids, anchor: ids.has(selection.anchor ?? '') ? selection.anchor : null };
}

export function selectedCount(selection: Selection, total: number): number {
  return selection.allMatching ? total : selection.ids.size;
}

/** What a bulk action targets: the chosen ids, or every issue the filter query matches. */
export function bulkTarget(
  selection: Selection,
  search: string,
): { ids: string[] } | { query: string } {
  return selection.allMatching ? { query: search.replace(/^\?/, '') } : { ids: [...selection.ids] };
}
