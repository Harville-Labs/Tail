import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { AttachmentView } from '@tail/server';
import { z } from 'zod';
import type { ToolOutput } from './format.ts';
import { projectByKey, type ToolContext } from './lookup.ts';

type Respond = (work: () => Promise<ToolOutput>) => Promise<CallToolResult>;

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

export function registerAttachmentTools(
  server: McpServer,
  ctx: ToolContext,
  respond: Respond,
  annotations: { read: ToolAnnotations; add: ToolAnnotations },
): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_attachments',
    {
      title: 'List attachments',
      description:
        'Lists the files attached to an issue and its comments. URLs are paths on this Tail server; fetching one needs the same token.',
      inputSchema: { key: z.string().min(3).max(24).describe('Issue key, like TAIL-12.') },
      annotations: annotations.read,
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

  if (!actor.scopes.includes('write')) return;

  const limit = services.attachments.maxBytes;
  server.registerTool(
    'add_attachment',
    {
      title: 'Add attachment',
      description: `Uploads a file (at most ${limit} bytes) to a project and returns Markdown for it. Put that Markdown in an issue body or comment with create_issue, update_issue, or add_comment to attach the file; an upload nothing links to within 24 hours is deleted. Accepts PNG, JPEG, GIF, WebP, AVIF, MP4, WebM, MOV, PDF, ZIP, SVG, and UTF-8 .txt, .log, .json, and .csv.`,
      inputSchema: {
        project: z.string().min(2).max(10).describe('Project key, like TAIL.'),
        filename: z
          .string()
          .min(1)
          .max(200)
          .describe('Shown to readers; the type comes from the bytes.'),
        contentBase64: z.base64().max(base64Length(limit)).describe('The file, base64-encoded.'),
      },
      annotations: annotations.add,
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
