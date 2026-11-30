/** GitHub App names are unique across GitHub and at most 34 characters long. */
const MAX_APP_NAME = 34;

export const GITHUB_WEB_URL = 'https://github.com';

/** The routes GitHub calls back on, relative to Tail's origin. */
export const GITHUB_APP_ROUTES = {
  webhook: '/webhooks/github',
  manifest: '/integrations/github/manifest',
  setup: '/integrations/github/setup',
} as const;

/** Where GitHub sends a user back after they sign in to link their account. */
export const ACCOUNT_ROUTES = { githubCallback: '/settings/account/github/callback' } as const;

/** The redirect URI the app must have for account links, on Tail's origin. */
export const accountRedirectUri = (origin: string) =>
  `${origin.replace(/\/+$/, '')}${ACCOUNT_ROUTES.githubCallback}`;

/** The REST API root for a GitHub web URL: api.github.com, or `/api/v3` on Enterprise Server. */
export function githubApiUrl(webUrl: string): string {
  const web = webUrl.replace(/\/+$/, '');
  return web === GITHUB_WEB_URL ? 'https://api.github.com' : `${web}/api/v3`;
}

/**
 * Bumped when `appManifest` changes what GitHub registers. GitHub has no API to change an
 * existing app's redirect URIs or events, so an admin updates older apps by hand.
 */
export const MANIFEST_VERSION = 2;

/** The webhook events Tail's sync reads. */
export const APP_EVENTS = [
  'issues',
  'issue_comment',
  'label',
  'milestone',
  'pull_request',
  'sub_issues',
  'issue_dependencies',
] as const;

/** The events Tail needs that the app on GitHub isn't subscribed to, in `APP_EVENTS` order. */
export function missingEvents(subscribed: readonly string[]): string[] {
  const have = new Set(subscribed);
  return APP_EVENTS.filter((event) => !have.has(event));
}

/** The app's own settings on GitHub, which only its owner can open. */
export function appSettingsUrl(input: {
  webUrl: string;
  slug: string;
  owner: { login: string; type: string };
}): string {
  const web = input.webUrl.replace(/\/+$/, '');
  const slug = encodeURIComponent(input.slug);
  return input.owner.type === 'Organization'
    ? `${web}/organizations/${encodeURIComponent(input.owner.login)}/settings/apps/${slug}`
    : `${web}/settings/apps/${slug}`;
}

export type AppManifest = {
  name: string;
  url: string;
  description: string;
  hook_attributes: { url: string; active: boolean };
  redirect_url: string;
  setup_url: string;
  setup_on_update: boolean;
  callback_urls: string[];
  public: boolean;
  default_permissions: Record<string, 'read' | 'write'>;
  default_events: string[];
};

/**
 * The manifest Tail registers its GitHub App from. `suffix` keeps two instances on the same host
 * from asking for the same name; the admin can rename the app on GitHub before creating it.
 */
export function appManifest(input: { origin: string; suffix: string }): AppManifest {
  const origin = input.origin.replace(/\/+$/, '');
  const host = new URL(origin).host;
  const room = MAX_APP_NAME - 'Tail () '.length - input.suffix.length;
  const name = `Tail (${host.slice(0, Math.max(room, 1))}) ${input.suffix}`;
  return {
    name,
    url: origin,
    description: `Two-way issue sync with the Tail instance at ${origin}.`,
    hook_attributes: { url: `${origin}${GITHUB_APP_ROUTES.webhook}`, active: true },
    redirect_url: `${origin}${GITHUB_APP_ROUTES.manifest}`,
    setup_url: `${origin}${GITHUB_APP_ROUTES.setup}`,
    setup_on_update: true,
    callback_urls: [accountRedirectUri(origin)],
    public: false,
    default_permissions: {
      issues: 'write',
      pull_requests: 'read',
      contents: 'read',
      metadata: 'read',
    },
    default_events: [...APP_EVENTS],
  };
}

/** Where the browser posts the manifest: a personal account's or an organization's new-app page. */
export function manifestFormUrl(input: {
  webUrl: string;
  organization: string | null;
  state: string;
}): string {
  const web = input.webUrl.replace(/\/+$/, '');
  const path = input.organization
    ? `/organizations/${encodeURIComponent(input.organization)}/settings/apps/new`
    : '/settings/apps/new';
  return `${web}${path}?state=${encodeURIComponent(input.state)}`;
}

/** The "Add to GitHub" page, where someone picks an account and repositories for the app. */
export function installUrl(input: { webUrl: string; slug: string; state: string }): string {
  const web = input.webUrl.replace(/\/+$/, '');
  return `${web}/apps/${encodeURIComponent(input.slug)}/installations/new?state=${encodeURIComponent(input.state)}`;
}

/** The login GitHub shows on issues and comments the app writes. */
export const botLogin = (slug: string) => `${slug}[bot]`;
