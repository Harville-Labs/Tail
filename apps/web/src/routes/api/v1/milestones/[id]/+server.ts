import { deleteMilestone, getMilestone, updateMilestone } from '#lib/server/api/resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(getMilestone);
export const PATCH = endpoint(updateMilestone);
export const DELETE = endpoint(deleteMilestone);
