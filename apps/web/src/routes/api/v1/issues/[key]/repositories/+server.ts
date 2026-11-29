import { addIssueRepository, listIssueRepositories } from '#lib/server/api/resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(listIssueRepositories);
export const POST = endpoint(addIssueRepository);
