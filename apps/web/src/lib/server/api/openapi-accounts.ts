import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { LinkedAccountList } from './account-schemas.ts';
import { errors, ok } from './openapi-helpers.ts';

/** Your linked GitHub and GitLab accounts. */
export const accountPaths = {
  '/api/v1/me/accounts': {
    get: {
      operationId: 'listMyLinkedAccounts',
      summary: 'List your linked GitHub and GitLab accounts',
      description:
        'Read-only. Sync maps assignees through these links. Link or unlink accounts in Settings → Linked accounts in the web app.',
      responses: { ...ok(LinkedAccountList), ...errors('401') },
    },
  },
} satisfies ZodOpenApiPathsObject;
