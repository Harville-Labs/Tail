import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAttachmentTools } from './attachment-tools.ts';
import { registerBulkTools } from './bulk-tools.ts';
import { registerConversationTools } from './conversation-tools.ts';
import { registerInboxTools } from './inbox-tools.ts';
import { registerIssueTools } from './issue-tools.ts';
import type { ToolContext } from './lookup.ts';
import { registerPlanningTools } from './planning-tools.ts';
import { registerProjectTools } from './project-tools.ts';
import { registerRelationTools } from './relation-tools.ts';
import { registerReportTools } from './report-tools.ts';
import { registerSettingsTools } from './settings-tools.ts';
import { registerTemplateTools } from './template-tools.ts';
import { canWrite } from './tool-kit.ts';
import { registerViewTools } from './view-tools.ts';
import { registerWorkflowTools } from './workflow-tools.ts';

/**
 * Registers the tools this actor may use. A read-only token sees only the tools that read, and
 * none of the reads whose permission needs a write token.
 */
export function registerTools(server: McpServer, ctx: ToolContext): void {
  registerProjectTools(server, ctx);
  registerIssueTools(server, ctx);
  registerConversationTools(server, ctx);
  registerWorkflowTools(server, ctx);
  registerPlanningTools(server, ctx);
  registerTemplateTools(server, ctx);
  registerViewTools(server, ctx);
  registerInboxTools(server, ctx);
  registerAttachmentTools(server, ctx);
  registerReportTools(server, ctx);
  if (canWrite(ctx)) {
    registerRelationTools(server, ctx);
    registerBulkTools(server, ctx);
    registerSettingsTools(server, ctx);
  }
}
