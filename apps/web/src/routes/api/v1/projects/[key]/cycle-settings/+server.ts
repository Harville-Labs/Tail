import { getCycleSettings, updateCycleSettings } from '#lib/server/api/resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(getCycleSettings);
export const PATCH = endpoint(updateCycleSettings);
