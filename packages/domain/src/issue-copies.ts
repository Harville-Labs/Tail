import { readMarker, withMarker } from './sync-recovery.ts';

const COPIES_LINE = '<!-- tail:copies -->';
const COPIES =
  /(?:\r?\n){0,2}<!-- tail:copies -->\r?\nAlso tracked in: ([^\r\n]*?)[ \t]*(?:\r?\n)*$/;

/**
 * Ends a provider issue's description with the URLs of its copies in the project's other
 * repositories, behind a hidden line that marks the footer as Tail's. No copies, no footer.
 */
export function withCopies(body: string, copies: readonly string[]): string {
  if (copies.length === 0) return body;
  return `${body}\n\n${COPIES_LINE}\nAlso tracked in: ${copies.join(', ')}`;
}

/** Splits Tail's copies footer from a description, so it never reaches Tail's body. */
export function readCopies(body: string): { body: string; copies: string[] } {
  const found = COPIES.exec(body);
  if (!found) return { body, copies: [] };
  const copies = (found[1] ?? '')
    .split(',')
    .map((url) => url.trim())
    .filter((url) => url.length > 0);
  return { body: body.slice(0, found.index), copies };
}

/** What Tail reads from a provider issue's description: the body, its marker, and its copies. */
export type IssueDescription = { body: string; tailId: string | null; copies: string[] };

export function readDescription(text: string): IssueDescription {
  const marked = readMarker(text);
  const { body, copies } = readCopies(marked.body);
  return { body, tailId: marked.tailId, copies };
}

/** The description Tail writes: the body, then the copies footer, then the marker when given. */
export function writeDescription(
  body: string,
  options: { copies: readonly string[]; tailId?: string },
): string {
  const withFooter = withCopies(body, options.copies);
  return options.tailId === undefined ? withFooter : withMarker(withFooter, options.tailId);
}

/** Whether a copy's footer already lists exactly these URLs, in this order. */
export function sameCopies(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((url, i) => url === b[i]);
}
