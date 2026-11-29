import type { NotificationMessage } from '@tail/domain';

/** Escapes text for Slack mrkdwn, so a title like `<!channel>` can't ping anyone. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function slackLink(url: string, label: string): string {
  const safeUrl = url.replace(/[<>|]/g, (c) => encodeURIComponent(c));
  return `<${safeUrl}|${escapeSlack(label)}>`;
}

/** The Block Kit message for a notification, plus its plain-text fallback. */
export function notificationBlocks(message: NotificationMessage) {
  const blocks: object[] = [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*${escapeSlack(message.heading)}*\n${slackLink(message.url, `${message.key}: ${message.title}`)}`,
      },
    },
    {
      type: 'context',
      elements: message.fields.map((field) => ({
        type: 'mrkdwn',
        text: `*${escapeSlack(field.label)}:* ${escapeSlack(field.value)}`,
      })),
    },
  ];
  if (message.links.length > 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: message.links.map((link) => slackLink(link.url, link.label)).join('\n'),
      },
    });
  }
  return { text: escapeSlack(message.fallback), blocks };
}
