import { createIssue, listIssues } from '#lib/server/api/resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(listIssues);
export const POST = endpoint(createIssue);
