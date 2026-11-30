import { z } from 'zod';

/** How Tail knows a provider account is a user's: GitHub sign-in, a GitLab status code, or an admin. */
export const ACCOUNT_VERIFICATIONS = ['github_oauth', 'gitlab_status', 'admin'] as const;
export const AccountVerification = z.enum(ACCOUNT_VERIFICATIONS);
export type AccountVerification = z.infer<typeof AccountVerification>;

/** A GitHub login or GitLab username, compared without case. */
export const AccountLogin = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/, 'must be a GitHub login or GitLab username')
  .transform((login) => login.toLowerCase());
