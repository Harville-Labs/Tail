import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { apiKeys } from "../db/schema/index.ts";
import { createUser, testDatabaseUrl, useTestDatabase } from "../testing.ts";
import { ForbiddenError, InvalidInputError, NotFoundError } from "./errors.ts";

describe.skipIf(!testDatabaseUrl)("api tokens", () => {
  const t = useTestDatabase();

  test("the plaintext is returned once, stored only as a SHA-256 hash, and verifies to the user", async () => {
    const { db, services } = t();
    const alice = await createUser(db, { instanceRole: "admin" });
    const { token, record } = await services.apiTokens.create(alice, {
      name: "laptop",
      scopes: ["read"],
    });
    expect(token.startsWith("tail_pat_")).toBe(true);
    expect(token.startsWith(record.prefix)).toBe(true);
    expect(record.prefix.length).toBe("tail_pat_".length + 6);
    expect(record).toMatchObject({ name: "laptop", scopes: ["read"], revokedAt: null });
    const [stored] = await db.select().from(apiKeys).where(eq(apiKeys.id, record.id));
    expect(stored?.key).toBe(createHash("sha256").update(token).digest("base64url"));
    expect(JSON.stringify(stored)).not.toContain(token);

    const actor = await services.apiTokens.verify(token, "mcp");
    expect(actor).toEqual({
      kind: "user",
      userId: alice.userId,
      instanceRole: "admin",
      via: "mcp",
      scopes: ["read"],
    });
    expect((await services.apiTokens.list(alice))[0]?.lastUsedAt).toBeInstanceOf(Date);
    expect(await services.apiTokens.verify(`${token}x`, "api")).toBeNull();
    expect(await services.apiTokens.verify("nonsense", "api")).toBeNull();
  });

  test("a token carries exactly the scopes it was created with", async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const both = await services.apiTokens.create(alice, { name: "default" });
    const write = await services.apiTokens.create(alice, { name: "w", scopes: ["write", "write"] });
    expect((await services.apiTokens.verify(both.token, "api"))?.scopes).toEqual(["read", "write"]);
    expect((await services.apiTokens.verify(write.token, "api"))?.scopes).toEqual(["write"]);
    expect((await services.apiTokens.list(alice)).map((token) => token.name).sort()).toEqual([
      "default",
      "w",
    ]);
  });

  test("a revoked or expired token no longer verifies", async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const { token, record } = await services.apiTokens.create(alice, { name: "ci" });
    await services.apiTokens.revoke(alice, record.id);
    expect(await services.apiTokens.verify(token, "api")).toBeNull();
    expect((await services.apiTokens.list(alice))[0]?.revokedAt).toBeInstanceOf(Date);
    await expect(services.apiTokens.revoke(alice, record.id)).rejects.toThrow(NotFoundError);

    const soon = await services.apiTokens.create(alice, {
      name: "short",
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(soon.record.expiresAt?.getTime()).toBeGreaterThan(Date.now());
    expect(await services.apiTokens.verify(soon.token, "api")).not.toBeNull();
    await db
      .update(apiKeys)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apiKeys.id, soon.record.id));
    expect(await services.apiTokens.verify(soon.token, "api")).toBeNull();
    await expect(
      services.apiTokens.create(alice, { name: "past", expiresAt: new Date(Date.now() - 1000) }),
    ).rejects.toThrow(InvalidInputError);
  });

  test("a token cannot mint tokens, users cannot revoke each other's, and admins can", async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const bob = await createUser(db);
    const admin = await createUser(db, { instanceRole: "admin" });
    const { token, record } = await services.apiTokens.create(alice, { name: "a" });
    const viaToken = await services.apiTokens.verify(token, "api");
    if (!viaToken) throw new Error("The token did not verify.");
    await expect(services.apiTokens.create(viaToken, { name: "b" })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(services.apiTokens.revoke(bob, record.id)).rejects.toThrow(NotFoundError);
    expect(await services.apiTokens.list(bob)).toEqual([]);
    await services.apiTokens.revoke(admin, record.id);
    expect(await services.apiTokens.verify(token, "api")).toBeNull();
  });

  test("the API key plugin's HTTP routes are off, so tokens are minted only by the service", async () => {
    const { auth } = t();
    for (const route of ["create", "list", "verify"]) {
      const response = await auth.handler(new Request(
        `http://localhost:5173/api/auth/api-key/${route}`,
        {
          method: route === "list" ? "GET" : "POST",
          headers: { "content-type": "application/json" },
          body: route === "list" ? null : JSON.stringify({ key: "tail_pat_x" }),
        },
      ));
      expect(response.status).toBe(404);
    }
  });
});
