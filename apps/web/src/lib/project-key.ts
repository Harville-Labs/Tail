import { ProjectKey } from '@tail/domain';

/** What is wrong with a project key as typed, or null when the server will accept its shape. */
export function keyProblem(key: string): string | null {
  if (ProjectKey.safeParse(key).success) return null;
  if (key === '') return 'Enter a key, like ACME.';
  if (/[^A-Z]/.test(key)) return 'Use letters only, A to Z. No digits, spaces, or symbols.';
  return key.length < 2 ? 'Use at least 2 letters.' : 'Use at most 10 letters.';
}

/** A key from a project name: a one-word name's first 4 letters, or the initials of several. */
export function suggestKey(name: string): string {
  const words = name
    .normalize('NFD')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter(Boolean);
  if (words.length === 1) return words[0]?.slice(0, 4) ?? '';
  return words
    .map((w) => w[0])
    .join('')
    .slice(0, 10);
}
