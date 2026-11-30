import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { githubApps, githubInstallations, integrations } from '../db/schema/index.ts';
import type { WebhookRequest } from '../providers/types.ts';
import { forgetRefusedDeletes } from '../services/integrations.ts';
import type { IntegrationRow, SyncDeps } from './context.ts';

const Account = z.object({ login: z.string(), type: z.string() }).nullish();
const InstallationRef = z.object({ id: z.number().int() });
const Envelope = z.object({
  action: z.string().optional(),
  installation: InstallationRef.optional(),
  repository: z.object({ full_name: z.string() }).optional(),
});
const InstallationPayload = z.object({
  action: z.string(),
  installation: InstallationRef.extend({ account: Account, html_url: z.string().optional() }),
});
const RepositoriesPayload = z.object({
  action: z.string(),
  installation: InstallationRef.extend({ account: Account }),
  repositories_removed: z.array(z.object({ full_name: z.string() })).default([]),
});

/**
 * What one delivery to the app's webhook is about. Issue, comment, and pull request events name
 * a repository and go to the integrations that sync it; installation events change which
 * integrations may run.
 */
export type AppDelivery =
  | { kind: 'repository'; installationId: number; repo: string }
  | { kind: 'installation'; payload: z.infer<typeof InstallationPayload> }
  | { kind: 'repositories'; payload: z.infer<typeof RepositoriesPayload> }
  | { kind: 'ignored'; reason: string };

export function parseAppDelivery(request: WebhookRequest): AppDelivery {
  const event = request.headers.get('x-github-event') ?? '';
  let json: unknown;
  try {
    json = JSON.parse(request.rawBody);
  } catch {
    return { kind: 'ignored', reason: 'The payload is not JSON.' };
  }
  if (event === 'installation') {
    const payload = InstallationPayload.safeParse(json);
    return payload.success
      ? { kind: 'installation', payload: payload.data }
      : { kind: 'ignored', reason: 'The installation payload is incomplete.' };
  }
  if (event === 'installation_repositories') {
    const payload = RepositoriesPayload.safeParse(json);
    return payload.success
      ? { kind: 'repositories', payload: payload.data }
      : { kind: 'ignored', reason: 'The installation repositories payload is incomplete.' };
  }
  const envelope = Envelope.safeParse(json);
  if (!envelope.success || !envelope.data.installation || !envelope.data.repository) {
    return { kind: 'ignored', reason: `A "${event || 'unnamed'}" event names no repository.` };
  }
  return {
    kind: 'repository',
    installationId: envelope.data.installation.id,
    repo: envelope.data.repository.full_name,
  };
}

/** The GitHub integrations a repository event belongs to, in any project. */
export async function integrationsFor(
  deps: Pick<SyncDeps, 'db'>,
  delivery: { installationId: number; repo: string },
): Promise<IntegrationRow[]> {
  return deps.db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.provider, 'github'),
        eq(integrations.githubInstallationId, delivery.installationId),
        sql`lower(${integrations.repo}) = lower(${delivery.repo})`,
      ),
    );
}

async function pause(
  deps: Pick<SyncDeps, 'db'>,
  where: ReturnType<typeof and>,
  message: string,
): Promise<number> {
  const rows = await deps.db
    .update(integrations)
    .set({ status: 'paused', lastError: message })
    .where(and(eq(integrations.provider, 'github'), where))
    .returning({ id: integrations.id });
  return rows.length;
}

/**
 * Applies an installation event: a removed or suspended installation, or a repository taken
 * away from it, pauses the integrations it served with a message saying how to fix it. Accepted
 * new permissions let its integrations try deleting issues again. Each
 * outcome is a state, so a redelivered event changes nothing more.
 */
export async function applyInstallationEvent(
  deps: Pick<SyncDeps, 'db'>,
  delivery: Extract<AppDelivery, { kind: 'installation' | 'repositories' }>,
): Promise<'queued' | 'ignored'> {
  const { installation, action } = delivery.payload;
  const account = installation.account?.login ?? 'its GitHub account';
  const byInstallation = eq(integrations.githubInstallationId, installation.id);
  if (delivery.kind === 'repositories') {
    if (action !== 'removed') return 'ignored';
    const removed = delivery.payload.repositories_removed.map((r) => r.full_name.toLowerCase());
    if (removed.length === 0) return 'ignored';
    await pause(
      deps,
      and(byInstallation, inArray(sql`lower(${integrations.repo})`, removed)),
      `The Tail GitHub App lost access to this repository on ${account}, so sync is paused. Grant the app access again with Manage on GitHub, then press Resume.`,
    );
    return 'queued';
  }
  if (action === 'deleted') {
    await pause(
      deps,
      byInstallation,
      `The Tail GitHub App was uninstalled from ${account} on GitHub, so sync is paused. Add it to GitHub again and connect this repository to resume.`,
    );
    await deps.db
      .delete(githubInstallations)
      .where(eq(githubInstallations.installationId, installation.id));
    return 'queued';
  }
  if (action === 'suspend') {
    await deps.db
      .update(githubInstallations)
      .set({ suspendedAt: new Date() })
      .where(eq(githubInstallations.installationId, installation.id));
    await pause(
      deps,
      byInstallation,
      `The Tail GitHub App was suspended on ${account}, so sync is paused. Unsuspend it in the account's GitHub settings, then press Resume.`,
    );
    return 'queued';
  }
  if (action === 'unsuspend') {
    await deps.db
      .update(githubInstallations)
      .set({ suspendedAt: null })
      .where(eq(githubInstallations.installationId, installation.id));
    return 'queued';
  }
  if (action === 'new_permissions_accepted') {
    await deps.db
      .update(integrations)
      .set(forgetRefusedDeletes)
      .where(and(eq(integrations.provider, 'github'), byInstallation));
    return 'queued';
  }
  if (action === 'created' && installation.account) {
    const htmlUrl = 'html_url' in installation ? installation.html_url : undefined;
    const [app] = await deps.db.select({ id: githubApps.id }).from(githubApps);
    if (!app) return 'ignored';
    await deps.db
      .insert(githubInstallations)
      .values({
        installationId: installation.id,
        appId: app.id,
        accountLogin: installation.account.login,
        accountType: installation.account.type,
        htmlUrl: htmlUrl ?? '',
      })
      .onConflictDoNothing();
    return 'queued';
  }
  return 'ignored';
}
