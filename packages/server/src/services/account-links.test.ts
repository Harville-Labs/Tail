import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { accountLinks, externalLinks, githubApps, integrations } from "../db/schema/index.ts";
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from "../testing.ts";
import { accountLinkService } from "./account-links.ts";
import { ConflictError, ForbiddenError, InvalidInputError } from "./errors.ts";

type Call = { method: string; url: string; headers: Headers; body: string | null };

/** A `fetch` that records each request and answers from `routes`, keyed by method and URL. */
function stubFetch(routes: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : null,
    };
    calls.push(call);
    const route = routes[`${call.method} ${call.url.split("?")[0]}`];
    return route ? route(call) : new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetcher, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const GITLAB = "https://gitlab.example";

async function setup(env: TestDb, routes: Record<string, (call: Call) => Response> = {}) {
  const alice = await createUser(env.db, { name: "Alice" });
  const bob = await createUser(env.db, { name: "Bob" });
  const admin = await createUser(env.db, { name: "Admin", instanceRole: "admin" });
  const project = await env.services.projects.create(admin, { key: "TAIL", name: "Tail" });
  await connectGitHubRepository(env, project.id, "acme/app");
  await env.db.insert(integrations).values({
    projectId: project.id,
    provider: "gitlab",
    baseUrl: GITLAB,
    repo: "acme/app",
    tokenCiphertext: env.secrets.seal("glpat-test"),
    webhookSecretCiphertext: env.secrets.seal("hook-secret"),
  });
  const stub = stubFetch(routes);
  let clock = new Date("2026-11-29T12:00:00Z");
  const service = accountLinkService({ ...env, fetch: stub.fetcher, now: () => clock });
  const later = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };
  return { alice, bob, admin, service, calls: stub.calls, later };
}

function githubRoutes(user = { id: 42, login: "Alice" }) {
  return {
    "POST https://github.com/login/oauth/access_token": () => json({ access_token: "ghu_secret" }),
    "GET https://api.github.com/user": (call: Call) =>
      call.headers.get("authorization") === "Bearer ghu_secret"
        ? json(user)
        : json({ message: "Bad credentials" }, 401),
  };
}

describe.skipIf(!testDatabaseUrl)("account links", () => {
  const t = useTestDatabase();

  test("lists the GitHub App and each GitLab instance a project syncs with", async () => {
    const s = await setup(t());
    expect(await s.service.linkable(s.alice)).toEqual([
      { provider: "github", baseUrl: "https://api.github.com", webUrl: "https://github.com" },
      { provider: "gitlab", baseUrl: GITLAB, webUrl: GITLAB },
    ]);
  });

  test("GitHub sign-in with PKCE links the login and keeps no token", async () => {
    const s = await setup(t(), githubRoutes());
    const url = new URL(await s.service.githubLinkUrl(s.alice));
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("Iv1.test");
    expect(url.searchParams.get("redirect_uri")).toBe(
      `${t().config.origin.replace(/\/+$/, "")}/settings/account/github/callback`,
    );
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");

    const { login, returnTo } = await s.service.finishGitHub(s.alice, {
      code: "the-code",
      state: url.searchParams.get("state") ?? "",
    });
    expect(login).toBe("alice");
    expect(returnTo).toBe("/settings/account");
    const exchange = JSON.parse(s.calls[0]?.body ?? "{}");
    expect(exchange).toMatchObject({ client_id: "Iv1.test", client_secret: "client-secret" });
    expect(createHash("sha256").update(exchange.code_verifier).digest("base64url")).toBe(
      url.searchParams.get("code_challenge") as string,
    );
    expect(await s.service.listMine(s.alice)).toMatchObject([{
      provider: "github",
      login: "alice",
      verifiedVia: "github_oauth",
    }]);
    const rows = await t().db.select().from(accountLinks);
    expect(JSON.stringify(rows)).not.toContain("ghu_secret");
    expect(rows[0]?.externalUserId).toBe("42");
  });

  test("GitHub’s return goes back to the path the link started from, deep link included", async () => {
    const s = await setup(t(), githubRoutes());
    const back = "/welcome/accounts?next=%2Fprojects%2FTAIL%2Fissues%2F7";
    const state = (returnTo: string) =>
      s.service
        .githubLinkUrl(s.alice, { returnTo })
        .then((url) => new URL(url).searchParams.get("state") ?? "");
    expect(
      (await s.service.finishGitHub(s.alice, { code: "c", state: await state(back) })).returnTo,
    ).toBe(back);
    expect(
      (
        await s.service.finishGitHub(s.alice, {
          code: "c",
          state: await state("https://evil.example/"),
        })
      ).returnTo,
    ).toBe("/settings/account");
  });

  test("a successful GitHub link marks the app’s redirect URI as confirmed", async () => {
    const s = await setup(t(), githubRoutes());
    const [before] = await t().db.select().from(githubApps);
    expect(before?.callbackConfirmedAt).toBeNull();
    expect(before?.manifestVersion).toBe(1);
    const state = new URL(await s.service.githubLinkUrl(s.alice)).searchParams.get("state") ?? "";
    await s.service.finishGitHub(s.alice, { code: "c", state });
    const [after] = await t().db.select().from(githubApps);
    expect(after?.callbackConfirmedAt).toBeInstanceOf(Date);
  });

  test("a GitHub return with another user’s state or a forged one links nothing", async () => {
    const s = await setup(t(), githubRoutes());
    const state = new URL(await s.service.githubLinkUrl(s.alice)).searchParams.get("state") ?? "";
    await expect(s.service.finishGitHub(s.bob, { code: "c", state })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(
      s.service.finishGitHub(s.alice, { code: "c", state: `${state}x` }),
    ).rejects.toThrow(ForbiddenError);
    expect(s.calls).toEqual([]);
    expect(await s.service.listMine(s.alice)).toEqual([]);
  });

  test("a GitHub state older than ten minutes is refused", async () => {
    const s = await setup(t(), githubRoutes());
    const state = new URL(await s.service.githubLinkUrl(s.alice)).searchParams.get("state") ?? "";
    s.later(10 * 60_000 + 1);
    await expect(s.service.finishGitHub(s.alice, { code: "c", state })).rejects.toThrow(
      ForbiddenError,
    );
    expect(s.calls).toEqual([]);
  });

  test("a login another user linked is refused", async () => {
    const s = await setup(t(), githubRoutes());
    await s.service.setByAdmin(s.admin, {
      userId: s.bob.userId,
      provider: "github",
      baseUrl: "https://api.github.com",
      login: "alice",
    });
    const state = new URL(await s.service.githubLinkUrl(s.alice)).searchParams.get("state") ?? "";
    await expect(s.service.finishGitHub(s.alice, { code: "c", state })).rejects.toThrow(
      ConflictError,
    );
  });

  test("a GitLab code in the user’s status links the account", async () => {
    let message = "Out today";
    const s = await setup(t(), {
      [`GET ${GITLAB}/api/v4/users/alice/status`]: () => json({ message }),
    });
    const start = await s.service.startGitLab(s.alice, { baseUrl: GITLAB, username: "Alice" });
    expect(start.code).toMatch(/^tail-[A-Za-z0-9]{10}$/);

    await expect(s.service.verifyGitLab(s.alice, { token: start.token })).rejects.toThrow(
      ConflictError,
    );
    expect(await s.service.listMine(s.alice)).toEqual([]);

    message = `Linking Tail ${start.code}`;
    expect(await s.service.verifyGitLab(s.alice, { token: start.token })).toBe("alice");
    expect(await s.service.listMine(s.alice)).toMatchObject([{
      provider: "gitlab",
      baseUrl: GITLAB,
      login: "alice",
      verifiedVia: "gitlab_status",
    }]);
    expect(s.calls[0]?.headers.get("authorization")).toBeNull();
  });

  test("a GitLab code is refused for another user, and GitLab elsewhere is not linkable", async () => {
    const s = await setup(t());
    const start = await s.service.startGitLab(s.alice, { baseUrl: GITLAB, username: "alice" });
    await expect(s.service.verifyGitLab(s.bob, { token: start.token })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(
      s.service.startGitLab(s.alice, { baseUrl: "https://evil.example", username: "alice" }),
    ).rejects.toThrow(InvalidInputError);
    expect(s.calls).toEqual([]);
  });

  test("admins set and remove anyone’s links; users remove only their own", async () => {
    const s = await setup(t());
    await expect(s.service.setByAdmin(s.alice, {
      userId: s.bob.userId,
      provider: "gitlab",
      baseUrl: GITLAB,
      login: "bob",
    })).rejects.toThrow(ForbiddenError);
    await s.service.setByAdmin(s.admin, {
      userId: s.bob.userId,
      provider: "gitlab",
      baseUrl: GITLAB,
      login: "Bob",
    });
    const [link] = await s.service.listFor(s.admin, s.bob.userId);
    expect(link).toMatchObject({ login: "bob", verifiedVia: "admin" });
    if (!link) throw new Error("No link.");
    await expect(s.service.remove(s.alice, link.id)).rejects.toThrow("Linked account not found.");
    await s.service.remove(s.admin, link.id);
    expect(await s.service.listFor(s.admin, s.bob.userId)).toEqual([]);
  });

  test("names the synced providers where a member has no linked account", async () => {
    const s = await setup(t());
    const env = t();
    const [project] = await env.services.projects.list(s.admin);
    if (!project) throw new Error("No project.");
    await env.services.memberships.add(s.admin, project.id, {
      email: s.alice.email,
      role: "member",
    });
    const issue = await env.services.issues.create(s.admin, project.id, { title: "Crash" });
    const [github] = await env.db
      .select()
      .from(integrations)
      .where(eq(integrations.provider, "github"));
    if (!github) throw new Error("No GitHub integration.");
    await env.db.insert(externalLinks).values({
      integrationId: github.id,
      kind: "issue",
      issueId: issue.id,
      externalId: "1",
      externalNumber: 1,
      externalUrl: "https://github.com/acme/app/issues/1",
    });
    expect(await s.service.unlinkedProviders(s.admin, issue.id)).toEqual({
      [s.admin.userId]: ["github"],
      [s.alice.userId]: ["github"],
    });
    await s.service.setByAdmin(s.admin, {
      userId: s.alice.userId,
      provider: "github",
      baseUrl: "https://api.github.com",
      login: "alice",
    });
    expect(await s.service.unlinkedProviders(s.admin, issue.id)).toEqual({
      [s.admin.userId]: ["github"],
    });
  });
});
