import { createComment, listComments } from '#lib/server/api/resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const GET = endpoint(listComments);
export const POST = endpoint(createComment);
