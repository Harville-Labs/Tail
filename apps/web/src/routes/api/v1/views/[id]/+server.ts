import { endpoint } from '#lib/server/api/route.ts';
import { deleteView, getView, updateView } from '#lib/server/api/view-resources.ts';

export const GET = endpoint(getView);
export const PATCH = endpoint(updateView);
export const DELETE = endpoint(deleteView);
