import type { InstanceRole } from '@tail/domain';
import type { OidcProviderConfig } from './config.ts';

/** Whether a new account with this email may be created. An empty allow-list admits every domain. */
export function emailDomainAllowed(email: string, allowedDomains: readonly string[]): boolean {
  if (allowedDomains.length === 0) return true;
  const domain = email.toLowerCase().split('@').at(-1) ?? '';
  return allowedDomains.includes(domain);
}

/**
 * The instance role an ID token's claims grant under a provider's admin mapping. The claim may be
 * a string or an array of strings, as IdPs send groups and roles either way.
 */
export function instanceRoleFromClaims(
  claims: Record<string, unknown>,
  admin: NonNullable<OidcProviderConfig['admin']>,
): InstanceRole {
  const value = claims[admin.claim];
  const granted = Array.isArray(value) ? value : [value];
  return granted.some((item) => typeof item === 'string' && admin.values.includes(item))
    ? 'admin'
    : 'user';
}
