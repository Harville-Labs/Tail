import { AccountLinkId, AccountVerification } from '@tail/domain';
import { z } from 'zod';
import 'zod-openapi';

export const LinkedAccount = z
  .object({
    id: AccountLinkId,
    provider: z.enum(['github', 'gitlab']),
    baseUrl: z.string().meta({
      description: 'The API root of the GitHub or GitLab instance.',
      example: 'https://api.github.com',
    }),
    webUrl: z.string().meta({ example: 'https://github.com' }),
    login: z.string().meta({ description: 'Lowercased.', example: 'octocat' }),
    verifiedVia: AccountVerification.meta({
      description:
        '`github_oauth`: signed in on GitHub. `gitlab_status`: a code in the GitLab status. `admin`: set by an instance admin.',
    }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'LinkedAccount' });

export const LinkedAccountList = z
  .object({ accounts: z.array(LinkedAccount) })
  .meta({ id: 'LinkedAccountList' });
