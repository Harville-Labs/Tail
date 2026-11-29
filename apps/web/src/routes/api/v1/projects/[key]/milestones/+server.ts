import { createMilestone, listMilestones } from '#lib/server/api/resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(listMilestones);
export const POST = endpoint(createMilestone);
