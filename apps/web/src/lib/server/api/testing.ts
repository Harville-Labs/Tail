import { expect } from "bun:test";
import type { Services } from "@tail/server";
import { createUser, type TestDb } from "@tail/server/testing";
import type { z } from "zod";
import { respond } from "./http.ts";
import type { ApiRequest } from "./resources.ts";

export type Call = {
  method?: string;
  path?: string;
  params?: Record<string, string>;
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
  clientAddress?: string;
};

/** Project TAIL with a write and a read-only token of its owner, and a token of someone outside it. */
export async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: "Owner" });
  const outsider = await createUser(db, { name: "Outsider" });
  const project = await services.projects.create(owner, { key: "TAIL", name: "Tail" });
  const write = await services.apiTokens.create(owner, { name: "cli" });
  const read = await services.apiTokens.create(owner, { name: "ro", scopes: ["read"] });
  const other = await services.apiTokens.create(outsider, { name: "cli" });
  return { owner, project, token: write.token, readOnly: read.token, outsider: other.token };
}

/** Builds the request a route would see, with a real Request object. */
export function apiRequest(call: Call): ApiRequest {
  const url = new URL(`http://tail.test${call.path ?? "/api/v1"}`);
  const headers: Record<string, string> = { ...call.headers };
  if (call.token) headers.authorization = `Bearer ${call.token}`;
  let body: string | undefined;
  if (call.body !== undefined) {
    body = typeof call.body === "string" ? call.body : JSON.stringify(call.body);
    headers["content-type"] ??= "application/json";
  }
  return {
    request: new Request(url, { method: call.method ?? "GET", headers, body: body ?? null }),
    url,
    params: call.params ?? {},
    clientAddress: call.clientAddress ?? "127.0.0.1",
  };
}

export function caller(services: () => Services) {
  return (
    handler: (req: ApiRequest, deps: { services: Services }) => Promise<Response>,
    call: Call,
  ) => respond(() => handler(apiRequest(call), { services: services() }));
}

/** Parses a response body against its documented schema, failing on undocumented fields. */
export async function documented<S extends z.ZodObject>(
  response: Response,
  schema: S,
): Promise<z.output<S>> {
  const body = (await response.json()) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(Object.keys(schema.shape).sort());
  return schema.parse(body);
}
