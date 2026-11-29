import { z } from 'zod';
import type { AttachmentId } from './ids.ts';

export const ATTACHMENT_KINDS = ['image', 'video', 'file'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/** A display name from whatever the client sent: no directories, no control characters. */
export const AttachmentFilename = z
  .string()
  .transform((value) =>
    (value.split(/[\\/]/).pop() ?? '')
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .trim()
      .slice(0, 200),
  )
  .pipe(z.string().min(1, 'needs a file name, like screenshot.png'));

/** The stable, same-origin URL Markdown uses for an attachment. Tail checks access on every fetch. */
export function attachmentPath(id: AttachmentId, filename: string): string {
  return `/attachments/${id}/${encodeURIComponent(filename)}`;
}

const REFERENCE =
  /\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//gi;

/** The attachment ids a Markdown body links to, each once, in order of first appearance. */
export function referencedAttachmentIds(body: string): string[] {
  return [...new Set([...body.matchAll(REFERENCE)].map((match) => (match[1] ?? '').toLowerCase()))];
}

/** The Markdown to paste into a body: an image embeds, anything else links. */
export function attachmentMarkdown(attachment: {
  id: AttachmentId;
  filename: string;
  kind: AttachmentKind;
}): string {
  const text = attachment.filename.replace(/[[\]\\]/g, '\\$&');
  const link = `[${text}](${attachmentPath(attachment.id, attachment.filename)})`;
  return attachment.kind === 'image' ? `!${link}` : link;
}

const LINK_TARGET = '](/attachments/';

/** Makes attachment links absolute, for a body leaving Tail for GitHub or GitLab. */
export function absoluteAttachmentLinks(body: string, origin: string): string {
  return body.replaceAll(LINK_TARGET, `](${origin}/attachments/`);
}

/** Undoes `absoluteAttachmentLinks`, so a body synced back in matches what Tail stored. */
export function relativeAttachmentLinks(body: string, origin: string): string {
  return body.replaceAll(`](${origin}/attachments/`, LINK_TARGET);
}
