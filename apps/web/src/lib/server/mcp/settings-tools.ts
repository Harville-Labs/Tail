import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { WebhookHealth } from '@tail/domain';
import { projectByKey, type ToolContext } from './lookup.ts';
import { projectKey, READ, respond } from './tool-kit.ts';

function webhookText(health: WebhookHealth): string {
  if (health.state === 'healthy')
    return `healthy, last delivery ${health.lastDeliveryAt.toISOString()}`;
  if (health.state === 'degraded') return `degraded (${health.reason}): ${health.detail}`;
  return 'no delivery yet';
}

/**
 * Read-only views of maintainer settings. The permissions behind them (`intake.manage`,
 * `integration.manage`) need a write token, so the caller registers these only for one.
 * Secrets never leave the services: integrations carry no token, and intake keys only their
 * public key.
 */
export function registerSettingsTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_integrations',
    {
      title: 'List integrations',
      description:
        'Shows the health of a project’s GitHub and GitLab sync: each repository, whether sync is active, paused, or failing, the last error, last poll, and webhook health. Never shows tokens or secrets. Needs the maintainer role and a write token.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const list = await services.integrations.list(actor, project.id);
        const rows = list.map((i) => ({
          provider: i.provider,
          repo: i.repo,
          baseUrl: i.baseUrl,
          status: i.status,
          lastError: i.lastError,
          lastPolledAt: i.lastPolledAt?.toISOString() ?? null,
          webhook: i.webhook.state,
          webhookDetail: webhookText(i.webhook),
          newIssuesOpenHere: i.pushNewIssues,
        }));
        const text =
          rows.length === 0
            ? `${project.key} has no GitHub or GitLab integrations.`
            : rows
                .map(
                  (r) =>
                    `${r.provider} ${r.repo}: ${r.status}, webhooks ${r.webhookDetail}, last poll ${r.lastPolledAt ?? 'never'}${r.lastError ? `, last error: ${r.lastError}` : ''}`,
                )
                .join('\n');
        return { text, data: { integrations: rows } };
      }),
  );

  server.registerTool(
    'list_intake_keys',
    {
      title: 'List intake keys',
      description:
        'Lists a project’s intake keys for public feedback forms: name, public key (tail_pk_...), allowed origins, and whether revoked. Needs the maintainer role and a write token.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const keys = await services.intakeKeys.list(actor, project.id);
        const rows = keys.map((k) => ({
          name: k.name,
          publicKey: k.publicKey,
          allowedOrigins: k.allowedOrigins,
          revoked: k.revokedAt !== null,
          createdAt: k.createdAt.toISOString(),
        }));
        const text =
          rows.length === 0
            ? `${project.key} has no intake keys.`
            : rows
                .map(
                  (r) =>
                    `${r.name}: ${r.publicKey}${r.revoked ? ' (revoked)' : ''}, origins ${r.allowedOrigins.join(', ') || 'none listed'}`,
                )
                .join('\n');
        return { text, data: { intakeKeys: rows } };
      }),
  );
}
