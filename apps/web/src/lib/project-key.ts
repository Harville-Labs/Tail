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

const MAX_KEY = 10;

/** The words of a repository name: `web-app`, `web_app`, and `webApp` are all "web app". */
function repositoryWords(repo: string): string[] {
  const name = repo.split('/').at(-1) ?? '';
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

/** A project name from a repository path: `acme/web-app` is "Web app". */
export function nameFromRepository(repo: string): string {
  const text = repositoryWords(repo).join(' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * A project key from a repository path that no project in `taken` uses yet. It comes from the
 * repository name like `suggestKey`, falls back to the owner's name, and adds a letter when the
 * key is taken.
 */
export function keyFromRepository(repo: string, taken: ReadonlySet<string>): string {
  const [owner = ''] = repo.split('/');
  let key = suggestKey(repositoryWords(repo).join(' '));
  if (key.length < 2) key = suggestKey(`${owner} ${key}`);
  if (key.length < 2) key = 'PROJ';
  if (!taken.has(key)) return key;
  const stem = key.slice(0, MAX_KEY - 1);
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (!taken.has(stem + letter)) return stem + letter;
  }
  return key;
}
