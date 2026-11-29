/**
 * What went wrong when a provider request failed without an HTTP response: the error's name and
 * message, and each cause below it. Fetch and signing errors carry no tokens or bodies, so this is
 * safe to log and to show to the admin who hit it.
 */
export function describeFailure(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (current instanceof Error) {
      const code = (current as Error & { code?: unknown }).code;
      parts.push(
        `${current.name}: ${current.message}${typeof code === 'string' ? ` (${code})` : ''}`,
      );
      current = current.cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return parts.join(' <- ').slice(0, 500) || 'unknown error';
}

/** The error a provider reports when its server gave no HTTP answer, logged with the real cause. */
export function unreachable<E>(
  provider: 'GitHub' | 'GitLab',
  error: unknown,
  make: (message: string) => E,
): E {
  const reason = describeFailure(error);
  const where =
    error instanceof Error ? (error.stack ?? '').split('\n').slice(1, 9).join('\n') : '';
  console.warn(
    `[${provider.toLowerCase()}] request failed without an HTTP response: ${reason}${where ? `\n${where}` : ''}`,
  );
  return make(`${provider} could not be reached: ${reason}`);
}
