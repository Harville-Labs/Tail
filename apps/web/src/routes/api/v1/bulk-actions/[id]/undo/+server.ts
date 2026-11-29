import { endpoint } from '#lib/server/api/route.ts';
import { undoBulkAction } from '#lib/server/api/view-resources.ts';

export const POST = endpoint(undoBulkAction);
