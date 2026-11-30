/** A GitHub or GitLab instance a user can link an account on, by the API root integrations store. */
export type LinkTarget = { provider: 'github' | 'gitlab'; baseUrl: string };

export const linkTargetKey = (target: LinkTarget): string => `${target.provider} ${target.baseUrl}`;

/**
 * The providers worth linking for a user: GitHub when the instance has a GitHub App and a
 * project they belong to syncs with it, and each GitLab instance a project of theirs syncs with.
 * Paused integrations don't count; one in error still syncs once fixed, so it does.
 */
export function relevantLinkTargets(input: {
  githubAppApiUrl: string | null;
  integrations: readonly (LinkTarget & { status: 'active' | 'paused' | 'error' })[];
}): LinkTarget[] {
  const found = new Map<string, LinkTarget>();
  for (const integration of input.integrations) {
    if (integration.status === 'paused') continue;
    if (integration.provider === 'github' && integration.baseUrl !== input.githubAppApiUrl) {
      continue;
    }
    const target = { provider: integration.provider, baseUrl: integration.baseUrl };
    found.set(linkTargetKey(target), target);
  }
  return [...found.values()].sort((a, b) => linkTargetKey(a).localeCompare(linkTargetKey(b)));
}

/**
 * Whether to send a user to the link-your-accounts step after signing in: some relevant provider
 * is unlinked and was not relevant yet when they last pressed Skip for now.
 */
export function accountPromptDue(input: {
  relevant: readonly LinkTarget[];
  linked: readonly LinkTarget[];
  dismissed: readonly string[];
}): boolean {
  const linked = new Set(input.linked.map(linkTargetKey));
  const dismissed = new Set(input.dismissed);
  return input.relevant.some(
    (target) => !linked.has(linkTargetKey(target)) && !dismissed.has(linkTargetKey(target)),
  );
}

/** A same-origin path from an untrusted `next` value, or `fallback` for anything else. */
export function localPath(value: string | null | undefined, fallback: string): string {
  if (!value?.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
  return value;
}
