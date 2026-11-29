import {
  ALERT_REASON_LABELS,
  type AlertActivity,
  type AlertReason,
  type IssueId,
  type NotificationMessage,
  STATUS_LABELS,
  type UserId,
} from '@tail/domain';

export type RenderedEmail = { subject: string; text: string; html: string };

export type Footer = { preferencesUrl: string; unsubscribeUrl: string };

/** One alert, ready to render: what happened, to which issue, and why this person hears of it. */
export type AlertItem = {
  issueId: IssueId;
  headline: string;
  excerpt: string | null;
  message: NotificationMessage;
  projectName: string;
  reason: AlertReason;
};

const EXCERPT_LIMIT = 4000;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > EXCERPT_LIMIT ? `${trimmed.slice(0, EXCERPT_LIMIT)}…` : trimmed;
}

/** Describes an activity in a sentence, from the recipient's point of view. */
export function alertHeadline(
  activity: AlertActivity,
  actorName: string,
  key: string,
  recipient: UserId,
  nameOf: (userId: UserId) => string,
): string {
  switch (activity.kind) {
    case 'issue.created':
      return `${actorName} opened ${key}`;
    case 'comment.created':
      return `${actorName} commented on ${key}`;
    case 'issue.changed': {
      const parts: string[] = [];
      if (activity.status) {
        const { from, to } = activity.status;
        parts.push(`changed the status from ${STATUS_LABELS[from]} to ${STATUS_LABELS[to]}`);
      }
      if (activity.assignee) {
        const { to } = activity.assignee;
        parts.push(
          to === null
            ? 'removed the assignee'
            : `assigned it to ${to === recipient ? 'you' : nameOf(to)}`,
        );
      }
      return `${actorName} ${parts.join(' and ')} on ${key}`;
    }
    default: {
      const _exhaustive: never = activity;
      throw new Error(`Unhandled activity ${JSON.stringify(_exhaustive)}`);
    }
  }
}

function itemText(item: AlertItem): string {
  const { message } = item;
  const lines = [item.headline, ''];
  if (item.excerpt) lines.push(clip(item.excerpt), '');
  lines.push(`${message.key} ${message.title}`);
  lines.push(message.fields.map((f) => `${f.label}: ${f.value}`).join(' · '));
  for (const link of message.links) lines.push(`${link.label}: ${link.url}`);
  lines.push(`View it in Tail: ${message.url}`);
  return lines.join('\n');
}

function itemHtml(item: AlertItem): string {
  const { message } = item;
  const excerpt = item.excerpt
    ? `<blockquote style="margin:12px 0;padding:0 12px;border-left:3px solid #d0d7de;white-space:pre-wrap">${escapeHtml(clip(item.excerpt))}</blockquote>`
    : '';
  const fields = message.fields
    .map((f) => `${escapeHtml(f.label)}: ${escapeHtml(f.value)}`)
    .join(' &middot; ');
  const links = message.links
    .map((l) => `<br><a href="${escapeHtml(l.url)}">${escapeHtml(l.label)}</a>`)
    .join('');
  return [
    `<p style="margin:0 0 8px"><strong>${escapeHtml(item.headline)}</strong></p>`,
    excerpt,
    `<p style="margin:8px 0"><a href="${escapeHtml(message.url)}">${escapeHtml(message.key)} ${escapeHtml(message.title)}</a><br>`,
    `<span style="color:#57606a">${fields}</span>${links}</p>`,
  ].join('');
}

function footerText(footer: Footer, why: string): string {
  return [
    '--',
    why,
    `Change your email alerts: ${footer.preferencesUrl}`,
    `Unsubscribe from all alerts: ${footer.unsubscribeUrl}`,
  ].join('\n');
}

function footerHtml(footer: Footer, why: string): string {
  return `<hr style="border:0;border-top:1px solid #d0d7de;margin:16px 0"><p style="color:#57606a;font-size:12px">${escapeHtml(why)}<br><a href="${escapeHtml(footer.preferencesUrl)}">Change your email alerts</a> &middot; <a href="${escapeHtml(footer.unsubscribeUrl)}">Unsubscribe from all alerts</a></p>`;
}

function page(body: string): string {
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2328">${body}</body></html>`;
}

export function renderAlert(item: AlertItem, footer: Footer): RenderedEmail {
  const why = `You get this because ${ALERT_REASON_LABELS[item.reason]}.`;
  return {
    subject: `[${item.projectName}] ${item.message.key} ${item.message.title}`,
    text: `${itemText(item)}\n\n${footerText(footer, why)}\n`,
    html: page(itemHtml(item) + footerHtml(footer, why)),
  };
}

export function renderDigest(items: readonly AlertItem[], footer: Footer): RenderedEmail {
  const count = items.length === 1 ? '1 update' : `${items.length} updates`;
  const why = 'You get this daily digest because you chose digest delivery for email alerts.';
  return {
    subject: `Tail digest: ${count}`,
    text: `${items.map(itemText).join('\n\n----\n\n')}\n\n${footerText(footer, why)}\n`,
    html: page(
      items.map(itemHtml).join('<hr style="border:0;border-top:1px solid #eaeef2">') +
        footerHtml(footer, why),
    ),
  };
}

/** An account email: a sentence of context and one link to act on. */
export function renderAccountEmail(input: {
  subject: string;
  intro: string;
  action: string;
  url: string;
  outro: string;
}): RenderedEmail {
  return {
    subject: input.subject,
    text: `${input.intro}\n\n${input.action}: ${input.url}\n\n${input.outro}\n`,
    html: page(
      `<p>${escapeHtml(input.intro)}</p><p><a href="${escapeHtml(input.url)}">${escapeHtml(input.action)}</a></p><p style="color:#57606a">${escapeHtml(input.outro)}</p>`,
    ),
  };
}
