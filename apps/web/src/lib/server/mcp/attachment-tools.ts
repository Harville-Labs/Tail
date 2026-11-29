import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AttachmentView } from '@tail/server';
import { z } from 'zod';
import { projectByKey, type ToolContext } from './lookup.ts';
import { ADD, canWrite, issueKey, projectKey, READ, respond } from './tool-kit.ts';

/** Base64 grows data by 4/3; the MCP body limit leaves room for an attachment at the cap. */
export function base64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4;
}

function summary(a: AttachmentView) {
  return {
    id: a.id,
    filename: a.filename,
    kind: a.kind,
    contentType: a.contentType,
    sizeBytes: a.sizeBytes,
    url: a.url,
    markdown: a.markdown,
    commentId: a.commentId,
  };
}

export function registerAttachmentTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_attachments',
    {
      title: 'List attachments',
      description:
        'Lists the files attached to an issue and its comments: name, kind, size, and URL. URLs are paths on this Tail server; fetching one needs the same token.',
      inputSchema: { key: issueKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        const list = await services.attachments.list(actor, issue.id);
        const text =
          list.length === 0
            ? `${issue.key} has no attachments.`
            : list
                .map((a) => `${a.filename} (${a.kind}, ${a.sizeBytes} bytes): ${a.url}`)
                .join('\n');
        return { text, data: { key: issue.key, attachments: list.map(summary) } };
      }),
  );

  if (!canWrite(ctx)) return;

  const limit = services.attachments.maxBytes;
  server.registerTool(
    'add_attachment',
    {
      title: 'Add attachment',
      description: `Uploads a base64 file (at most ${limit} bytes) and returns Markdown for it. Put that Markdown in a body or comment (create_issue, update_issue, add_comment) to attach it; unlinked uploads are deleted after 24 hours. Accepts images, MP4, WebM, MOV, PDF, ZIP, SVG, and UTF-8 .txt, .log, .json, .csv.`,
      inputSchema: {
        project: projectKey,
        filename: z
          .string()
          .min(1)
          .max(200)
          .describe('Shown to readers; the type comes from the bytes.'),
        contentBase64: z.base64().max(base64Length(limit)).describe('The file, base64-encoded.'),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const bytes = Buffer.from(args.contentBase64, 'base64');
        const attachment = await services.attachments.upload(actor, project.id, {
          filename: args.filename,
          declaredSize: bytes.byteLength,
          body: new Blob([bytes]).stream(),
        });
        return {
          text: `Uploaded ${attachment.filename}. Add this to a body or comment to attach it:\n\n${attachment.markdown}`,
          data: summary(attachment),
        };
      }),
  );
}
