import { describe, expect, test } from "bun:test";
import { createAuth } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { user } from "./db/schema/index.ts";
import type { RenderedEmail } from "./mail/render.ts";
import { testDatabaseUrl, useTestDatabase } from "./testing.ts";

const MAIL_ENV = { SMTP_URL: "smtp://localhost:1025", MAIL_FROM: "tail@example.test" };
const body = { email: "ada@example.test", password: "correct horse", name: "Ada" };

describe.skipIf(!testDatabaseUrl)("account email", () => {
  const t = useTestDatabase();

  function authWithMail() {
    const sent: { to: string; email: RenderedEmail }[] = [];
    const auth = createAuth({
      config: loadConfig(MAIL_ENV),
      db: t().db,
      sendAccountEmail: async (to, email) => sent.push({ to, email }),
    });
    return { auth, sent };
  }

  test("with SMTP, sign-up sends a verification link and sign-in waits until it is used", async () => {
    const { auth, sent } = authWithMail();
    await auth.api.signUpEmail({ body });
    expect(sent.map((s) => [s.to, s.email.subject])).toEqual([[
      "ada@example.test",
      "Confirm your email for Tail",
    ]]);
    await expect(
      auth.api.signInEmail({ body: { email: body.email, password: body.password } }),
    ).rejects.toThrow(/verif/i);

    const url = new URL(/https?:\/\/\S+/.exec(sent[0]?.email.text ?? "")?.[0] ?? "");
    await auth.api.verifyEmail({ query: { token: url.searchParams.get("token") ?? "" } });
    const signedIn = await auth.api.signInEmail({
      body: { email: body.email, password: body.password },
    });
    expect(signedIn.user.emailVerified).toBe(true);
  });

  test("with SMTP, a password reset link sets a new password", async () => {
    const { auth, sent } = authWithMail();
    await auth.api.signUpEmail({ body });
    sent.length = 0;
    await auth.api.requestPasswordReset({
      body: { email: body.email, redirectTo: "/reset-password" },
    });
    expect(sent[0]?.email.subject).toBe("Reset your Tail password");
    const link = /https?:\/\/\S+/.exec(sent[0]?.email.text ?? "")?.[0] ?? "";
    const token = new URL(link).pathname.split("/").at(-1) ?? "";
    await auth.api.resetPassword({ body: { token, newPassword: "a new long password" } });
    await t().db.update(user).set({ emailVerified: true });
    await expect(
      auth.api.signInEmail({ body: { email: body.email, password: body.password } }),
    ).rejects.toThrow();
    const signedIn = await auth.api.signInEmail({
      body: { email: body.email, password: "a new long password" },
    });
    expect(signedIn.user.email).toBe(body.email);
  });

  test("without SMTP, nobody is asked to verify and sign-up signs in at once", async () => {
    const sent: unknown[] = [];
    const auth = createAuth({
      config: loadConfig({}),
      db: t().db,
      sendAccountEmail: async (to) => sent.push(to),
    });
    const result = await auth.api.signUpEmail({ body });
    expect(result.token).toBeString();
    expect(sent).toEqual([]);
  });
});
