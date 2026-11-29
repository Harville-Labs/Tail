import { endpoint } from '#lib/server/api/route.ts';
import { bulkUpdateIssues } from '#lib/server/api/view-resources.ts';

export const POST = endpoint(bulkUpdateIssues);
