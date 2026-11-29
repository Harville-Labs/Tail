import { handleMcpRequest } from '#lib/server/mcp/handler.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

const handle: RequestHandler = async ({ request }) =>
  handleMcpRequest(request, (await runtime()).services);

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
