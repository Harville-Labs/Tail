import type { Actor } from '@tail/domain';
import { oidcRedirectUri } from '../auth.ts';
import type { ServiceContext } from './context.ts';
import { ForbiddenError } from './errors.ts';

export type SignInOptions = {
  passwordEnabled: boolean;
  providers: { id: string; name: string }[];
};

export type ProviderSettings = {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  scopes: string[];
  redirectUri: string;
  trustEmail: boolean;
  admin: { claim: string; values: string[] } | null;
};

export type SignInSettings = SignInOptions & {
  allowedEmailDomains: string[];
  providers: ProviderSettings[];
};

/** How people sign in. Operators set it with environment variables; this only reads it. */
export function signInMethodService(ctx: ServiceContext) {
  const { origin, auth } = ctx.config;

  return {
    /** What the sign-in and sign-up pages offer. Shown to everyone, so it holds no settings. */
    options(): SignInOptions {
      return {
        passwordEnabled: auth.passwordEnabled,
        providers: auth.oidc.map(({ id, name }) => ({ id, name })),
      };
    },

    /** The full sign-in configuration, without client secrets, for instance admins. */
    async settings(actor: Actor): Promise<SignInSettings> {
      if (actor.kind !== 'user' || actor.instanceRole !== 'admin') {
        throw new ForbiddenError('Only an instance admin may view sign-in settings.');
      }
      return {
        passwordEnabled: auth.passwordEnabled,
        allowedEmailDomains: auth.allowedEmailDomains,
        providers: auth.oidc.map((provider) => ({
          id: provider.id,
          name: provider.name,
          issuer: provider.issuer,
          clientId: provider.clientId,
          scopes: provider.scopes,
          redirectUri: oidcRedirectUri(origin, provider.id),
          trustEmail: provider.trustEmail,
          admin: provider.admin,
        })),
      };
    },
  };
}
