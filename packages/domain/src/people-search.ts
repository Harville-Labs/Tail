import { z } from 'zod';

export const PEOPLE_QUERY_MAX = 100;
export const PEOPLE_RESULT_LIMIT = 20;
const MAX_TERMS = 8;

export const PeopleQuery = z
  .string()
  .max(PEOPLE_QUERY_MAX, `Search for at most ${PEOPLE_QUERY_MAX} characters.`);

export type Person = { name: string; email: string };

/** Code point indexes into `name` and `email` that the query matched, for highlighting. */
export type PersonMatch = { score: number; name: number[]; email: number[] };

type FieldMatch = { score: number; positions: number[] };

/** The lowercase words of a search, at most eight. */
export function queryTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_TERMS);
}

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

function substring(term: string[], text: string[]): FieldMatch | null {
  let best: FieldMatch | null = null;
  for (let start = 0; start + term.length <= text.length; start++) {
    if (!term.every((ch, j) => text[start + j] === ch)) continue;
    const score = start === 0 ? 40 : !isWordChar(text[start - 1]) ? 30 : 20;
    if (!best || score > best.score) {
      best = { score, positions: term.map((_, j) => start + j) };
    }
    if (score === 40) break;
  }
  return best;
}

function subsequence(term: string[], text: string[]): FieldMatch | null {
  const positions: number[] = [];
  let at = 0;
  for (const ch of term) {
    while (at < text.length && text[at] !== ch) at++;
    if (at === text.length) return null;
    positions.push(at++);
  }
  const first = positions[0] ?? 0;
  const gaps = (positions.at(-1) ?? 0) - first + 1 - term.length;
  return { score: 10 - Math.min(gaps, 9) * 0.5, positions };
}

function matchField(term: string[], text: string[]): FieldMatch | null {
  return substring(term, text) ?? subsequence(term, text);
}

const fold = (text: string) => Array.from(text, (ch) => ch.toLowerCase());

/**
 * Scores how well a search matches a person, or null when some word of it matches neither the
 * name nor the email. Each word scores most as a prefix, then at a word start, then anywhere in
 * the text, then as letters in order with gaps; a search that appears whole scores extra.
 */
export function matchPerson(query: string, person: Person): PersonMatch | null {
  const terms = queryTerms(query);
  if (terms.length === 0) return { score: 0, name: [], email: [] };
  const name = fold(person.name);
  const email = fold(person.email);
  const hits = { name: new Set<number>(), email: new Set<number>() };
  let score = 0;
  for (const term of terms) {
    const chars = Array.from(term);
    const inName = matchField(chars, name);
    const inEmail = matchField(chars, email);
    if (!inName && !inEmail) return null;
    const field = inName && (!inEmail || inName.score >= inEmail.score) ? 'name' : 'email';
    const hit = (field === 'name' ? inName : inEmail) as FieldMatch;
    score += hit.score;
    for (const position of hit.positions) hits[field].add(position);
  }
  const whole = terms.join(' ');
  if (email.join('') === whole) score += 100;
  else if (terms.length > 1 && name.join('').includes(whole)) score += 50;
  const sorted = (set: Set<number>) => [...set].sort((a, b) => a - b);
  return { score, name: sorted(hits.name), email: sorted(hits.email) };
}

/** The best matches first; ties keep their input order, so pass people most recent first. */
export function rankPeople<T extends Person>(
  query: string,
  people: readonly T[],
  limit = PEOPLE_RESULT_LIMIT,
): T[] {
  return people
    .map((person, index) => ({ person, index, match: matchPerson(query, person) }))
    .filter((entry) => entry.match !== null)
    .sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0) || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.person);
}

/** Splits `text` into runs that the match did and didn't cover, for rendering highlights. */
export function highlightRuns(
  text: string,
  positions: readonly number[],
): { text: string; hit: boolean }[] {
  const marked = new Set(positions);
  const runs: { text: string; hit: boolean }[] = [];
  Array.from(text).forEach((ch, index) => {
    const hit = marked.has(index);
    const last = runs.at(-1);
    if (last && last.hit === hit) last.text += ch;
    else runs.push({ text: ch, hit });
  });
  return runs;
}
