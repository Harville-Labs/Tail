/** Where this instance serves MCP and the REST API, for the API tokens page. */
export function tokenEndpoints(origin: string): { mcp: string; rest: string } {
  const base = origin.replace(/\/+$/, '');
  return { mcp: `${base}/mcp`, rest: `${base}/api/v1` };
}

export const AUTH_HEADER_EXAMPLE = 'Authorization: Bearer tail_pat_…';

/** An `mcpServers` entry for clients that take a URL and headers, such as Cursor. */
export function mcpClientConfig(origin: string, token: string): string {
  const config = {
    mcpServers: {
      tail: { url: tokenEndpoints(origin).mcp, headers: { Authorization: `Bearer ${token}` } },
    },
  };
  return JSON.stringify(config, null, 2);
}

/** A curl call that lists the projects the token can see. */
export function curlExample(origin: string, token: string): string {
  return `curl -H "Authorization: Bearer ${token}" \\\n  ${tokenEndpoints(origin).rest}/projects`;
}

export const TOKEN_EXPIRY_CHOICES = [
  { value: '30', label: '30 days', days: 30 },
  { value: '90', label: '90 days', days: 90 },
  { value: '365', label: '1 year', days: 365 },
  { value: 'never', label: 'Never', days: null },
] as const;

/**
 * When a token created now with this expiry choice stops working; null for never. Returns
 * undefined for a value that isn't one of the choices.
 */
export function tokenExpiresAt(choice: string, now: Date): Date | null | undefined {
  const found = TOKEN_EXPIRY_CHOICES.find((c) => c.value === choice);
  if (!found) return undefined;
  return found.days === null ? null : new Date(now.getTime() + found.days * 86_400_000);
}
