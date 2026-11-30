import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { MemberCandidateList, MemberCandidatesQuery } from './member-schemas.ts';
import { errors, ok, READ } from './openapi-helpers.ts';
import { KeyParam, MemberList } from './schemas.ts';

/** Listing a project's members and the people who could join it. */
export const memberPaths = {
  '/api/v1/projects/{key}/members': {
    get: {
      operationId: 'listMembers',
      summary: 'List a project’s members and their roles',
      requestParams: { path: KeyParam },
      responses: { ...ok(MemberList), ...errors(...READ) },
    },
  },
  '/api/v1/projects/{key}/member-candidates': {
    get: {
      operationId: 'listMemberCandidates',
      summary: 'Search the people with an account who could be added to a project (owners)',
      description:
        'Needs a role that may manage members and a token with the `write` scope. Searches are rate limited per user.',
      requestParams: { path: KeyParam, query: MemberCandidatesQuery },
      responses: { ...ok(MemberCandidateList), ...errors(...READ, '422', '429') },
    },
  },
} satisfies ZodOpenApiPathsObject;
