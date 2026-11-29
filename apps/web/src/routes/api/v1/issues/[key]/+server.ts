import { deleteIssue, getIssue, updateIssue } from '#lib/server/api/resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(getIssue);
export const PATCH = endpoint(updateIssue);
export const DELETE = endpoint(deleteIssue);
