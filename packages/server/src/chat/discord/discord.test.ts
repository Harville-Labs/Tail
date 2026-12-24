import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { renderNotification } from "@tail/domain";
import { statusRef } from "@tail/domain/testing";
import { registerDiscordCommands, TAIL_COMMAND } from "./commands.ts";
import { escapeDiscord, notificationEmbed } from "./embed.ts";
import { fakeDiscord } from "./fake-discord.ts";
import { discordNotifier } from "./notifier.ts";
import { discordVerifier } from "./verify.ts";
import { DiscordWebhookUrl, parseDiscordWebhookUrl } from "./webhook-url.ts";

const WEBHOOK_ID = "1234567890123456789";
const WEBHOOK_TOKEN = "abcDEF_123-ghiJKLmnoPQRstuVWXyz0123456789abcdefghijklmnopqrstuvwx";
const WEBHOOK_URL = `https://discord.com/api/webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}`;

const message = renderNotification({
  issue: {
    key: "SHOP-3",
    title: "@everyone **look** <@123>",
    status: statusRef("Triage"),
    type: "feedback",
    source: "intake",
    milestone: null,
    dueDate: null,
    intakeMeta: null,
  },
  project: { key: "SHOP", name: "Shop" },
  issueUrl: "https://tail.example/projects/SHOP/issues/3",
  links: [
    {
      provider: "github",
      kind: "issue",
      state: null,
      repo: "acme/shop",
      externalNumber: 9,
      externalUrl: "https://github.com/acme/shop/issues/9",
    },
    {
      provider: "github",
      kind: "pull_request",
      state: "merged",
      repo: "acme/shop",
      externalNumber: 12,
      externalUrl: "https://github.com/acme/shop/pull/12",
    },
  ],
});

describe("Discord embed meta", () => {
  test("escape meta names and values so they render as typed", () => {
    const withMeta = renderNotification({
      issue: {
        key: "SHOP-4",
        title: "Meta",
        status: statusRef("Triage"),
        type: "feedback",
        source: "intake",
        milestone: null,
        dueDate: null,
        intakeMeta: [{ name: "**bold**", value: "[link](https://evil.test)" }],
      },
      project: { key: "SHOP", name: "Shop" },
      issueUrl: "https://tail.example/projects/SHOP/issues/4",
      links: [],
    });
    const field = notificationEmbed(withMeta).embeds[0]?.fields.at(-1);
    expect(field).toEqual({
      name: "\\*\\*bold\\*\\*",
      value: "\\[link\\]\\(https://evil.test\\)",
      inline: true,
    });
  });
});

describe("Discord webhook URLs", () => {
  test("accept Discord’s own hosts and store one canonical discord.com URL", () => {
    for (const host of ["discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com"]) {
      expect(
        DiscordWebhookUrl.parse(`https://${host}/api/v10/webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}`),
      ).toEqual({ id: WEBHOOK_ID, url: WEBHOOK_URL });
    }
  });

  test("refuse other hosts, plain http, credentials, ports, and other Discord paths", () => {
    const path = `/api/webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}`;
    for (const url of [
      `https://discord.com.evil.example${path}`,
      `https://evil.example/discord.com${path}`,
      `http://discord.com${path}`,
      `https://user:pw@discord.com${path}`,
      `https://discord.com:8443${path}`,
      `https://discord.com/api/channels/${WEBHOOK_ID}/messages`,
      "not a url",
    ]) {
      expect(parseDiscordWebhookUrl(url)).toBeNull();
    }
    expect(() => DiscordWebhookUrl.parse("https://example.com/hook")).toThrow("Copy Webhook URL");
  });
});

describe("Discord embeds", () => {
  test("disable every mention and escape markdown in user text, linking Tail, the GitHub issue, and the pull request", () => {
    const body = notificationEmbed(message);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body).not.toHaveProperty("content");
    const [embed] = body.embeds;
    expect(embed?.title).toBe("SHOP-3: @everyone \\*\\*look\\*\\* <@123>");
    expect(embed?.url).toBe("https://tail.example/projects/SHOP/issues/3");
    expect(embed?.author.name).toBe("New feedback in Shop");
    expect(embed?.fields).toContainEqual({
      name: "Reported",
      value: "via feedback form",
      inline: true,
    });
    expect(embed?.fields.at(-1)).toEqual({
      name: "Linked",
      value:
        "[GitHub acme/shop#9](https://github.com/acme/shop/issues/9)\n[GitHub pull request acme/shop#12 \\(merged\\)](https://github.com/acme/shop/pull/12)",
      inline: false,
    });
  });
});

test("escapeDiscord escapes headings, quotes, and lists only where a line starts", () => {
  expect(escapeDiscord("# a #b\n> c\n- d-e [f](g)")).toBe(
    "\\# a #b\n\\> c\n\\- d-e \\[f\\]\\(g\\)",
  );
});

describe("Discord notifier", () => {
  const target = { channelId: null, botToken: null, webhookUrl: WEBHOOK_URL };

  test("posts with wait=true and edits the same message id", async () => {
    const discord = fakeDiscord();
    const notifier = discordNotifier({ apiUrl: discord.apiUrl, fetch: discord.fetch });
    const { externalMessageId } = await notifier.post(target, message);
    expect(await notifier.update(target, externalMessageId, message)).toBe("updated");

    expect(discord.calls.map((c) => [c.method, c.path])).toEqual([
      ["POST", `webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}?wait=true`],
      ["PATCH", `webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}/messages/${externalMessageId}`],
    ]);
    for (const call of discord.calls) {
      expect(call.body).toMatchObject({ allowed_mentions: { parse: [] } });
    }
  });

  test("reports a message deleted in Discord as missing, and a deleted webhook as an error", async () => {
    const discord = fakeDiscord();
    const notifier = discordNotifier({ apiUrl: discord.apiUrl, fetch: discord.fetch });
    const { externalMessageId } = await notifier.post(target, message);
    discord.messages.delete(externalMessageId);
    expect(await notifier.update(target, externalMessageId, message)).toBe("missing");

    const gone = discordNotifier({
      apiUrl: discord.apiUrl,
      fetch: (async () =>
        Response.json({ message: "Unknown Webhook", code: 10015 }, { status: 404 })) as never,
    });
    await expect(gone.post(target, message)).rejects.toThrow("add a new webhook URL");
    await expect(gone.update(target, "1", message)).rejects.toThrow("code 10015");
    await expect(notifier.post({ ...target, webhookUrl: null }, message)).rejects.toThrow(
      "no valid webhook URL",
    );
  });
});

describe("discordVerifier", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const hex = (key: KeyObject) =>
    Buffer.from(key.export({ format: "jwk" }).x ?? "", "base64url").toString("hex");
  const verify = discordVerifier(hex(publicKey));
  const now = 1_800_000_000;
  const rawBody = '{"type":1}';
  const signed = (timestamp: number, body = rawBody, key = privateKey) =>
    new Headers({
      "x-signature-timestamp": String(timestamp),
      "x-signature-ed25519": sign(null, Buffer.from(`${timestamp}${body}`), key).toString("hex"),
    });

  test("accepts a body signed with the application’s key inside the five-minute window", () => {
    expect(verify({ headers: signed(now - 299), rawBody, nowSeconds: now })).toBe(true);
  });

  test("refuses another key, an edited body, stale or future timestamps, and garbled headers", () => {
    const check = (headers: Headers, body = rawBody) =>
      verify({ headers, rawBody: body, nowSeconds: now });
    const other = generateKeyPairSync("ed25519").privateKey;
    expect(check(signed(now, rawBody, other))).toBe(false);
    expect(check(signed(now), '{"type":2}')).toBe(false);
    expect(check(signed(now - 301))).toBe(false);
    expect(check(signed(now + 301))).toBe(false);
    const garbled = signed(now);
    garbled.set("x-signature-ed25519", "zz".repeat(64));
    expect(check(garbled)).toBe(false);
    const short = signed(now);
    short.set("x-signature-ed25519", "ab");
    expect(check(short)).toBe(false);
    const badTime = signed(now);
    badTime.set("x-signature-timestamp", "17e8");
    expect(check(badTime)).toBe(false);
    expect(check(new Headers())).toBe(false);
  });
});

describe("registerDiscordCommands", () => {
  test("replaces the global commands with /tail using the bot token", async () => {
    const discord = fakeDiscord();
    const names = await registerDiscordCommands({
      applicationId: "111",
      botToken: "bot-token",
      apiUrl: discord.apiUrl,
      fetch: discord.fetch,
    });
    expect(names).toEqual(["tail"]);
    expect(discord.calls).toEqual([{
      method: "PUT",
      path: "applications/111/commands",
      body: [TAIL_COMMAND],
    }]);
  });
});
