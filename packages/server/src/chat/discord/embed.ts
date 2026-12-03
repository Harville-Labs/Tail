import type { NotificationMessage } from '@tail/domain';

const TITLE_MAX = 256;
const FIELD_MAX = 1024;

/**
 * Escapes Discord markdown so issue text renders as typed. Headings, quotes, and lists only
 * start a line. Mentions are turned off separately.
 */
export function escapeDiscord(text: string): string {
  return text.replace(/[\\*_~`|[\]()]/g, '\\$&').replace(/^([#>-])/gm, '\\$1');
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function discordLink(url: string, label: string): string {
  const safeUrl = url.replace(/[()\s]/g, (c) => encodeURIComponent(c));
  return `[${escapeDiscord(label)}](${safeUrl})`;
}

function linkLines(message: NotificationMessage): string {
  let value = '';
  for (const link of message.links) {
    const line = discordLink(link.url, link.label);
    if (value.length + line.length + 1 > FIELD_MAX) break;
    value = value ? `${value}\n${line}` : line;
  }
  return value;
}

/**
 * The webhook message body for a notification: one embed, with every mention type disabled so
 * a title like `@everyone` can't ping anyone.
 */
export function notificationEmbed(message: NotificationMessage) {
  const fields = message.fields.map((field) => ({
    name: clip(escapeDiscord(field.label), TITLE_MAX),
    value: clip(escapeDiscord(field.value), FIELD_MAX),
    inline: true,
  }));
  const links = linkLines(message);
  if (links) fields.push({ name: 'Linked', value: links, inline: false });
  return {
    embeds: [
      {
        author: { name: clip(message.heading, TITLE_MAX) },
        title: clip(escapeDiscord(`${message.key}: ${message.title}`), TITLE_MAX),
        url: message.url,
        fields,
      },
    ],
    allowed_mentions: { parse: [] },
  };
}
