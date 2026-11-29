import type { ProviderKind } from '@tail/server/providers';

const JSON_ONLY: Record<ProviderKind, string> = {
  github:
    "Tail reads GitHub webhooks as JSON. Its GitHub App sends them that way; if you edited the app's webhook settings on GitHub, set Content type back to application/json.",
  gitlab: 'Tail reads GitLab webhooks as JSON. Send them with Content-Type application/json.',
};

/** Why a webhook delivery's body type is refused, or null for JSON (or no type at all). */
export function notJson(provider: ProviderKind, headers: Headers): string | null {
  const type = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  return type && type !== 'application/json' ? JSON_ONLY[provider] : null;
}
