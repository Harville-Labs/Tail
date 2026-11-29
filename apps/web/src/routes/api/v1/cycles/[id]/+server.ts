import { getCycle, updateCycle } from '#lib/server/api/resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(getCycle);
export const PATCH = endpoint(updateCycle);
