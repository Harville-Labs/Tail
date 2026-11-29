import { openApiDocument } from '#lib/server/api/openapi.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
  const { config } = await runtime();
  return Response.json(openApiDocument(config.origin));
};
