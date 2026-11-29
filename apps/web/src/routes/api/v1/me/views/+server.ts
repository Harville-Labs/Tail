import { endpoint } from '#lib/server/api/route.ts';
import { createMyView, listMyViews } from '#lib/server/api/view-resources.ts';

export const GET = endpoint(listMyViews);
export const POST = endpoint(createMyView);
