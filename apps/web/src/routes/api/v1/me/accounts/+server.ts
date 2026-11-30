import { listMyAccounts } from '#lib/server/api/account-resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(listMyAccounts);
