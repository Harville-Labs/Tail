/// <reference types="bun" />
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { UserActor } from '@tail/domain';
import { createUser, type TestDb } from '@tail/server/testing';
import { handleMcpRequest } from './handler.ts';

export const URL_ = 'http://tail.test/mcp';

/** An owner and a viewer in project TAIL, which has the label bug. */
export async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const viewer = await createUser(env.db, { name: 'Viewer' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await env.services.memberships.add(owner, project.id, { email: viewer.email, role: 'viewer' });
  await env.services.labels.create(owner, project.id, { name: 'bug' });
  return { owner, viewer, project };
}

export async function tokenFor(env: TestDb, owner: UserActor, scopes: ('read' | 'write')[]) {
  const { token } = await env.services.apiTokens.create(owner, { name: 'mcp', scopes });
  return token;
}

export async function connect(env: TestDb, token: string) {
  const transport = new StreamableHTTPClientTransport(new URL(URL_), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: (input, init) => handleMcpRequest(new Request(input, init), env.services),
  });
  const client = new Client({ name: 'tail-test', version: '0.0.0' });
  await client.connect(transport);
  return client;
}

type Result = Awaited<ReturnType<Client['callTool']>>;

export function text(result: Result): string {
  const [first] = result.content as { type: string; text: string }[];
  return first?.text ?? '';
}
