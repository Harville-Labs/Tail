import { ProjectId, UserId } from '@tail/domain';
import { z } from 'zod';
import type { SecretBox } from '../crypto.ts';
import type { Database } from '../db/client.ts';
import { githubApps, type githubInstallations } from '../db/schema/index.ts';
import type { GitHubAppCredentials, InstallationRepository } from '../providers/github-app.ts';
import { ImportOptions } from './integrations.ts';

/** How long the browser may take on GitHub before the signed state expires. */
export const GITHUB_STATE_TTL_MS = 30 * 60_000;
/** Slack between GitHub's clock and ours when judging whether an installation is new. */
export const CLOCK_SKEW_MS = 2 * 60_000;

export const ManifestState = z.object({
  userId: UserId,
  webUrl: z.string(),
  returnTo: z.enum(['admin', 'setup']),
});
export const InstallState = z.object({
  userId: UserId,
  projectId: ProjectId.nullable(),
  issuedAt: z.number(),
});

export const StartManifestInput = z.object({
  webUrl: z
    .url({
      protocol: /^https?$/,
      error: 'must be an https:// URL, like https://github.example.com',
    })
    .transform((url) => url.replace(/\/+$/, ''))
    .optional(),
  organization: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,39}$/, 'must be an organization name, like acme')
    .optional(),
  returnTo: z.enum(['admin', 'setup']).default('admin'),
});

export const ConnectRepositoriesInput = z.object({
  installationId: z.number().int().positive(),
  repos: z.array(z.string().min(1)).min(1, 'Choose at least one repository.'),
  options: ImportOptions.default({ pushNewIssues: false, importScope: 'open' }),
});

export type GitHubAppView = {
  slug: string;
  name: string;
  appId: number;
  ownerLogin: string | null;
  htmlUrl: string;
  webUrl: string;
  createdAt: Date;
};

export type InstallationView = {
  installationId: number;
  accountLogin: string;
  accountType: string;
  /** The installation's settings on GitHub, where repositories are granted. */
  htmlUrl: string;
  suspended: boolean;
};

export type RepositoryChoice = InstallationRepository & {
  /** Whether the project already syncs it. */
  connected: boolean;
};

export const appColumns = {
  slug: githubApps.slug,
  name: githubApps.name,
  appId: githubApps.appId,
  ownerLogin: githubApps.ownerLogin,
  htmlUrl: githubApps.htmlUrl,
  webUrl: githubApps.webUrl,
  createdAt: githubApps.createdAt,
};

/** The stored app with its secrets opened, for the GitHub App client. */
export async function loadGitHubAppCredentials(
  db: Database,
  secrets: SecretBox,
): Promise<GitHubAppCredentials | null> {
  const [row] = await db.select().from(githubApps);
  if (!row) return null;
  return {
    apiUrl: row.apiUrl,
    webUrl: row.webUrl,
    appId: row.appId,
    slug: row.slug,
    privateKey: secrets.open(row.privateKeyCiphertext),
    webhookSecret: secrets.open(row.webhookSecretCiphertext),
  };
}

export const installationView = (
  row: typeof githubInstallations.$inferSelect,
): InstallationView => ({
  installationId: row.installationId,
  accountLogin: row.accountLogin,
  accountType: row.accountType,
  htmlUrl: row.htmlUrl,
  suspended: row.suspendedAt !== null,
});
