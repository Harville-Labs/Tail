import { createHash, createHmac } from 'node:crypto';
import {
  type AccountLinkId,
  AccountLogin,
  type AccountVerification,
  type Actor,
  type IssueId,
  localPath,
  UserId,
} from '@tail/domain';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { createSigner, deriveKey, randomToken } from '../crypto.ts';
import {
  accountLinks,
  externalLinks,
  githubApps,
  integrations,
  memberships,
} from '../db/schema/index.ts';
import {
  githubAuthorizeUrl,
  githubUserFromCode,
  gitlabStatusMessage,
} from '../providers/account-verify.ts';
import { accountRedirectUri } from '../providers/github-app-manifest.ts';
import { ProviderError, type ProviderKind } from '../providers/types.ts';
import { removeAccountLink, saveAccountLink, webUrlOf } from './account-link-queries.ts';
import {
  authorize,
  issueProjectId,
  requireAdmin,
  requireUser,
  requireWriteScope,
  type ServiceContext,
} from './context.ts';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  parseInput,
} from './errors.ts';

/** How long the browser may take on GitHub before the link's state expires. */
const GITHUB_LINK_TTL_MS = 10 * 60_000;
/** How long a GitLab code stays good, so there is time to set the status. */
const GITLAB_CODE_TTL_MS = 30 * 60_000;
const NO_GITHUB_APP =
  'This instance has no GitHub App. An instance admin creates it under Admin → GitHub App.';

export type AccountLinkView = {
  id: AccountLinkId;
  userId: UserId;
  provider: ProviderKind;
  baseUrl: string;
  webUrl: string;
  login: string;
  verifiedVia: AccountVerification;
  createdAt: Date;
};

/** A GitHub or GitLab this instance syncs with, which a user may link an account on. */
export type LinkableProvider = { provider: ProviderKind; baseUrl: string; webUrl: string };

const ProviderInput = z.enum(['github', 'gitlab']);
/** Where GitHub's return lands when the link started without a return path. */
export const LINKED_ACCOUNTS_PATH = '/settings/account';
const GitHubState = z.object({
  userId: UserId,
  nonce: z.string(),
  returnTo: z.string().default(LINKED_ACCOUNTS_PATH),
});
const GitLabState = z.object({
  userId: UserId,
  baseUrl: z.string(),
  username: z.string(),
  nonce: z.string(),
});
const StartGitLabInput = z.object({ baseUrl: z.string().min(1), username: AccountLogin });
const AdminLinkInput = z.object({
  userId: UserId,
  provider: ProviderInput,
  baseUrl: z.string().min(1),
  login: AccountLogin,
});

const columns = {
  id: accountLinks.id,
  userId: accountLinks.userId,
  provider: accountLinks.provider,
  baseUrl: accountLinks.baseUrl,
  login: accountLinks.login,
  verifiedVia: accountLinks.verifiedVia,
  createdAt: accountLinks.createdAt,
};

const view = (row: Omit<AccountLinkView, 'webUrl'>): AccountLinkView => ({
  ...row,
  webUrl: webUrlOf(row.provider, row.baseUrl),
});

function providerFailure(error: unknown): never {
  if (error instanceof ProviderError) throw new InvalidInputError(error.message);
  throw error;
}

/**
 * Users' verified GitHub and GitLab accounts, which sync maps assignees through (ADR 0009).
 * GitHub proves an account with a sign-in through the instance's GitHub App, whose user token
 * is used once to read who signed in and never kept. GitLab instances have no app Tail can sign
 * in through, so a user proves an account by putting a one-time code in their public status.
 * Instance admins may set or remove anyone's links without proof.
 */
export function accountLinkService(ctx: ServiceContext) {
  const { db, secrets, jobs } = ctx;
  const key = deriveKey(ctx.config.secretKey, 'account-links');
  const signer = createSigner(key);
  const now = () => (ctx.now?.() ?? new Date()).getTime();
  const derived = (purpose: string, nonce: string) =>
    createHmac('sha256', key).update(`${purpose}\n${nonce}`).digest('base64url');
  const callbackUrl = () => accountRedirectUri(ctx.config.origin);

  async function linkable(): Promise<LinkableProvider[]> {
    const [app] = await db
      .select({ apiUrl: githubApps.apiUrl, webUrl: githubApps.webUrl })
      .from(githubApps);
    const gitlab = await db
      .selectDistinct({ baseUrl: integrations.baseUrl })
      .from(integrations)
      .where(eq(integrations.provider, 'gitlab'))
      .orderBy(asc(integrations.baseUrl));
    return [
      ...(app ? [{ provider: 'github' as const, baseUrl: app.apiUrl, webUrl: app.webUrl }] : []),
      ...gitlab.map((row) => ({
        provider: 'gitlab' as const,
        baseUrl: row.baseUrl,
        webUrl: webUrlOf('gitlab', row.baseUrl),
      })),
    ];
  }

  async function requireLinkable(provider: ProviderKind, baseUrl: string) {
    const found = (await linkable()).find(
      (choice) => choice.provider === provider && choice.baseUrl === baseUrl,
    );
    if (!found) {
      throw new InvalidInputError(
        provider === 'github'
          ? NO_GITHUB_APP
          : `No project here syncs with GitLab at ${baseUrl}, so Tail can't link accounts there.`,
      );
    }
    return found;
  }

  async function listOf(userId: UserId): Promise<AccountLinkView[]> {
    const rows = await db
      .select(columns)
      .from(accountLinks)
      .where(eq(accountLinks.userId, userId))
      .orderBy(asc(accountLinks.provider), asc(accountLinks.baseUrl));
    return rows.map(view);
  }

  async function save(link: Parameters<typeof saveAccountLink>[2]) {
    await db.transaction((tx) => saveAccountLink(tx, jobs, link));
  }

  return {
    /** The providers this instance syncs with, which accounts can be linked on. */
    async linkable(actor: Actor): Promise<LinkableProvider[]> {
      requireUser(actor, 'link accounts');
      return linkable();
    },

    async listMine(actor: Actor): Promise<AccountLinkView[]> {
      const user = requireUser(actor, 'see linked accounts');
      return listOf(user.userId);
    },

    async listFor(actor: Actor, userId: UserId): Promise<AccountLinkView[]> {
      requireAdmin(actor, "see other users' linked accounts");
      return listOf(parseInput(UserId, userId));
    },

    /** Removes a link: your own, or anyone's for an instance admin. */
    async remove(actor: Actor, linkId: AccountLinkId): Promise<void> {
      const user = requireUser(actor, 'unlink accounts');
      requireWriteScope(user, 'unlink accounts');
      const [row] = await db.select().from(accountLinks).where(eq(accountLinks.id, linkId));
      if (!row || (row.userId !== user.userId && user.instanceRole !== 'admin')) {
        throw new NotFoundError('Linked account not found.');
      }
      await db.transaction((tx) => removeAccountLink(tx, row));
    },

    /** Links a login to a user without proof, for an instance admin. */
    async setByAdmin(actor: Actor, input: z.input<typeof AdminLinkInput>): Promise<void> {
      const admin = requireAdmin(actor, "link other users' accounts");
      requireWriteScope(admin, "link other users' accounts");
      const data = parseInput(AdminLinkInput, input);
      await requireLinkable(data.provider, data.baseUrl);
      await save({ ...data, externalUserId: null, verifiedVia: 'admin' });
    },

    /**
     * For each project member, the providers this issue is synced with where they have no
     * linked account, so the provider can't show them as its assignee.
     */
    async unlinkedProviders(
      actor: Actor,
      issueId: IssueId,
    ): Promise<Record<UserId, ProviderKind[]>> {
      const projectId = await issueProjectId(db, issueId);
      await authorize(db, actor, projectId, 'issue.read');
      const synced = await db
        .selectDistinct({ provider: integrations.provider, baseUrl: integrations.baseUrl })
        .from(externalLinks)
        .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
        .where(and(eq(externalLinks.issueId, issueId), eq(externalLinks.kind, 'issue')));
      const members = await db
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(eq(memberships.projectId, projectId));
      const ids = members.map((member) => member.userId);
      const links =
        synced.length === 0 || ids.length === 0
          ? []
          : await db
              .select({
                userId: accountLinks.userId,
                provider: accountLinks.provider,
                baseUrl: accountLinks.baseUrl,
              })
              .from(accountLinks)
              .where(inArray(accountLinks.userId, ids));
      const hints: Record<UserId, ProviderKind[]> = {};
      for (const userId of ids) {
        const missing = synced.filter(
          (target) =>
            !links.some(
              (link) =>
                link.userId === userId &&
                link.provider === target.provider &&
                link.baseUrl === target.baseUrl,
            ),
        );
        const kinds = [...new Set(missing.map((target) => target.provider))];
        if (kinds.length > 0) hints[userId] = kinds;
      }
      return hints;
    },

    /**
     * Where to send the browser to sign in on GitHub, with a state that names the user and the
     * Tail path to come back to.
     */
    async githubLinkUrl(actor: Actor, options: { returnTo?: string | null } = {}): Promise<string> {
      const user = requireUser(actor, 'link a GitHub account');
      const returnTo = localPath(options.returnTo, LINKED_ACCOUNTS_PATH);
      const [app] = await db.select().from(githubApps);
      if (!app) throw new NotFoundError(NO_GITHUB_APP);
      const nonce = randomToken('', 16);
      const verifier = derived('pkce', nonce);
      return githubAuthorizeUrl({
        webUrl: app.webUrl,
        clientId: app.clientId,
        redirectUri: callbackUrl(),
        state: signer.sign(
          'github',
          { userId: user.userId, nonce, returnTo },
          GITHUB_LINK_TTL_MS,
          now(),
        ),
        challenge: createHash('sha256').update(verifier).digest('base64url'),
      });
    },

    /**
     * Takes GitHub's return: checks the state, reads who signed in, and links that login. GitHub
     * only returns to a registered redirect URI, so a link also proves the app's is right.
     */
    async finishGitHub(
      actor: Actor,
      input: { code: string; state: string },
    ): Promise<{ login: string; returnTo: string }> {
      const user = requireUser(actor, 'link a GitHub account');
      const state = signer.verify('github', input.state, GitHubState, now());
      if (!state || state.userId !== user.userId) {
        throw new ForbiddenError(
          'This GitHub link expired or was started by someone else. Press Link with GitHub again.',
        );
      }
      const [app] = await db.select().from(githubApps);
      if (!app) throw new NotFoundError(NO_GITHUB_APP);
      const who = await githubUserFromCode({
        fetch: ctx.fetch,
        webUrl: app.webUrl,
        apiUrl: app.apiUrl,
        clientId: app.clientId,
        clientSecret: secrets.open(app.clientSecretCiphertext),
        code: input.code,
        redirectUri: callbackUrl(),
        verifier: derived('pkce', state.nonce),
      }).catch(providerFailure);
      await save({
        userId: user.userId,
        provider: 'github',
        baseUrl: app.apiUrl,
        login: who.login,
        externalUserId: who.id,
        verifiedVia: 'github_oauth',
      });
      await db
        .update(githubApps)
        .set({ callbackConfirmedAt: new Date(now()) })
        .where(and(eq(githubApps.id, app.id), isNull(githubApps.callbackConfirmedAt)));
      return { login: who.login.toLowerCase(), returnTo: state.returnTo };
    },

    /** A code to put in your GitLab status, and the token that Verify sends back. */
    async startGitLab(
      actor: Actor,
      input: z.input<typeof StartGitLabInput>,
    ): Promise<{ code: string; token: string; username: string; webUrl: string }> {
      const user = requireUser(actor, 'link a GitLab account');
      const data = parseInput(StartGitLabInput, input);
      const target = await requireLinkable('gitlab', data.baseUrl);
      const nonce = randomToken('', 16);
      const token = signer.sign(
        'gitlab',
        { userId: user.userId, baseUrl: data.baseUrl, username: data.username, nonce },
        GITLAB_CODE_TTL_MS,
        now(),
      );
      return {
        code: gitlabCode(derived('gitlab', nonce)),
        token,
        username: data.username,
        webUrl: target.webUrl,
      };
    },

    /** Reads the user's GitLab status and links the account when the code is in it. */
    async verifyGitLab(actor: Actor, input: { token: string }): Promise<string> {
      const user = requireUser(actor, 'link a GitLab account');
      const state = signer.verify('gitlab', input.token, GitLabState, now());
      if (!state || state.userId !== user.userId) {
        throw new ForbiddenError('This code expired. Press Get a code again.');
      }
      await requireLinkable('gitlab', state.baseUrl);
      const code = gitlabCode(derived('gitlab', state.nonce));
      const message = await gitlabStatusMessage({
        fetch: ctx.fetch,
        baseUrl: state.baseUrl,
        username: state.username,
      }).catch(providerFailure);
      if (message === null) {
        throw new InvalidInputError(`GitLab has no user @${state.username}. Check the username.`);
      }
      if (!message.includes(code)) {
        throw new ConflictError(
          `Tail didn't find ${code} in @${state.username}'s GitLab status. Set your status message to include it, then press Verify again.`,
        );
      }
      await save({
        userId: user.userId,
        provider: 'gitlab',
        baseUrl: state.baseUrl,
        login: state.username,
        externalUserId: null,
        verifiedVia: 'gitlab_status',
      });
      return state.username;
    },
  };
}

const gitlabCode = (digest: string) => `tail-${digest.replace(/[^A-Za-z0-9]/g, '').slice(0, 10)}`;

export type AccountLinkService = ReturnType<typeof accountLinkService>;
