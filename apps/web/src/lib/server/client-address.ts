import { CLIENT_ADDRESS_HEADER } from '@tail/server';

/**
 * The client's address. Behind a trusted proxy that names the client in `header`, it is the
 * last entry, the one the proxy wrote; earlier entries come from the client and can be forged.
 */
export function clientAddress(
  headers: Headers,
  header: string | null,
  direct: () => string,
): string {
  const value = header ? headers.get(header) : null;
  const last = value?.split(',').at(-1)?.trim();
  return last || direct();
}

/** Overwrites the header better-auth reads, replacing any copy the client sent. */
export function stampClientAddress(
  headers: Headers,
  header: string | null,
  direct: () => string,
): void {
  headers.set(CLIENT_ADDRESS_HEADER, clientAddress(headers, header, direct));
}
