export type PickOption = { value: string; label: string; color?: string };

/** The list length above which a picker shows a search field. */
export const SEARCH_THRESHOLD = 8;

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

const tokens = (query: string) => fold(query).split(/\s+/).filter(Boolean);

/** How well a label matches every token: 0 starts with it, 1 a word starts with it, 2 contains it, null no match. */
function rank(label: string, words: readonly string[]): number | null {
  const text = fold(label);
  let worst = 0;
  for (const word of words) {
    const at = text.indexOf(word);
    if (at === -1) return null;
    const score = at === 0 ? 0 : /[\s\-_/.:]/.test(text.charAt(at - 1)) ? 1 : 2;
    if (score > worst) worst = score;
  }
  return worst;
}

/** The options whose labels contain every word of the query, best matches first, ties in list order. */
export function filterOptions<T extends { label: string }>(
  options: readonly T[],
  query: string,
): T[] {
  const words = tokens(query);
  if (words.length === 0) return [...options];
  return options
    .map((option, index) => ({ option, index, score: rank(option.label, words) }))
    .filter((entry): entry is typeof entry & { score: number } => entry.score !== null)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.option);
}

export type Run = { text: string; hit: boolean };

/** Splits a label into runs, marking the stretches the query words matched. */
export function matchRuns(label: string, query: string): Run[] {
  const words = tokens(query);
  const text = fold(label);
  if (words.length === 0 || text.length !== label.length) return [{ text: label, hit: false }];
  const marked = new Array<boolean>(label.length).fill(false);
  for (const word of words) {
    const at = text.indexOf(word);
    if (at !== -1) marked.fill(true, at, at + word.length);
  }
  const runs: Run[] = [];
  for (let i = 0; i < label.length; i++) {
    const hit = marked[i] ?? false;
    const last = runs.at(-1);
    if (last && last.hit === hit) last.text += label.charAt(i);
    else runs.push({ text: label.charAt(i), hit });
  }
  return runs;
}

/** The first `max` items to show as chips and how many more the trigger counts as "+N". */
export function chipSummary<T>(items: readonly T[], max: number): { shown: T[]; hidden: number } {
  return { shown: items.slice(0, max), hidden: Math.max(0, items.length - max) };
}

/** Moves an active index through a list of `size` items, wrapping at both ends. */
export function stepIndex(current: number, step: number, size: number): number {
  if (size === 0) return -1;
  if (current < 0) return step > 0 ? 0 : size - 1;
  return (current + step + size) % size;
}
