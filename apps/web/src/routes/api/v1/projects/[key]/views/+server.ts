import { endpoint } from '#lib/server/api/route.ts';
import { createProjectView, listProjectViews } from '#lib/server/api/view-resources.ts';

export const GET = endpoint(listProjectViews);
export const POST = endpoint(createProjectView);
