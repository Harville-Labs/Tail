import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Services } from '@tail/server';
import { registerTools } from './tools.ts';

const MAX_BODY_BYTES = 256 * 1024;

function bearerToken(request: Request): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get('authorization') ?? '');
  return match?.[1] ?? null;
}

function jsonError(status: number, message: string, headers: Record<string, string>): Response {
  return Response.json(
    { jsonrpc: '2.0', error: { code: -32000, message }, id: null },
    { status, headers },
  );
}

function unauthorized(sentToken: boolean): Response {
  const challenge = sentToken
    ? 'Bearer realm="tail", error="invalid_token", error_description="The token is unknown, expired, or revoked."'
    : 'Bearer realm="tail"';
  return jsonError(
    401,
    sentToken
      ? 'This API token is unknown, expired, or revoked. Create a new personal API token in Tail.'
      : 'Send a personal API token as "Authorization: Bearer tail_pat_...".',
    { 'WWW-Authenticate': challenge },
  );
}

/**
 * Serves one MCP request in stateless mode: each POST gets its own server and transport, built
 * for the token's actor, so the tools listed are the ones that actor may call.
 */
export async function handleMcpRequest(request: Request, services: Services): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonError(405, 'Tail serves MCP statelessly; send JSON-RPC messages with POST.', {
      Allow: 'POST',
    });
  }
  const token = bearerToken(request);
  const actor = token ? await services.apiTokens.verify(token, 'mcp') : null;
  if (!actor) return unauthorized(token !== null);

  const server = new McpServer({ name: 'tail', version: '0.1.0' });
  registerTools(server, { services, actor });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_BODY_BYTES,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
