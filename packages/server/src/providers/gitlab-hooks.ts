import { z } from 'zod';
import type { ProjectApi } from './gitlab-labels.ts';
import { parse } from './gitlab-records.ts';
import { type IssueProvider, ProviderError } from './types.ts';

const TRIGGERS = {
  issues_events: true,
  note_events: true,
  merge_requests_events: true,
  milestone_events: true,
} as const;

const Hook = z.object({
  id: z.number().int(),
  url: z.string(),
  alert_status: z.string().nullish(),
  disabled_until: z.string().nullish(),
  issues_events: z.boolean().optional(),
  note_events: z.boolean().optional(),
  merge_requests_events: z.boolean().optional(),
  milestone_events: z.boolean().optional(),
  token_present: z.boolean().optional(),
});

const UNREADABLE = new Set<string>(['auth', 'forbidden', 'not_found']);

/**
 * Reading and setting up Tail's project webhook. A trigger the hook's answer leaves out is one
 * this GitLab doesn't offer, like milestone events before 18.2, so it never counts as missing.
 * `token_present` arrives from GitLab 19.0; an update sends the token only when it says false.
 */
export function gitlabHookMethods(api: ProjectApi) {
  async function findHook(client: ReturnType<ProjectApi>, url: string) {
    const { data } = await client.get('/hooks');
    if (!Array.isArray(data)) return null;
    return data.map((row) => parse(Hook, row)).find((hook) => hook.url === url) ?? null;
  }

  return {
    async getWebhookStatus({ connection, signal, url }) {
      let hook: z.infer<typeof Hook> | null;
      try {
        hook = await findHook(api(connection, signal), url);
      } catch (error) {
        if (error instanceof ProviderError && UNREADABLE.has(error.kind))
          return { state: 'unknown' };
        throw error;
      }
      if (!hook) return { state: 'problem', detail: `No webhook on GitLab points at ${url}.` };
      const until = hook.disabled_until ? new Date(hook.disabled_until) : null;
      if (hook.alert_status === 'disabled') {
        return {
          state: 'problem',
          detail: 'GitLab disabled the webhook after repeated failed deliveries.',
        };
      }
      if (hook.alert_status === 'temporarily_disabled' || (until && until > new Date())) {
        return {
          state: 'problem',
          detail: `GitLab paused the webhook after failed deliveries${until ? ` until ${until.toISOString()}` : ''}.`,
        };
      }
      return { state: 'ok' };
    },

    async ensureWebhook({ connection, signal, url, secret }) {
      const client = api(connection, signal);
      const hook = await findHook(client, url);
      if (!hook) {
        await client.post('/hooks', {
          url,
          token: secret,
          ...TRIGGERS,
          push_events: false,
          enable_ssl_verification: url.startsWith('https://'),
        });
        return 'created';
      }
      const missing = Object.keys(TRIGGERS).some(
        (trigger) => hook[trigger as keyof typeof TRIGGERS] === false,
      );
      const tokenless = hook.token_present === false;
      if (!missing && !tokenless) return 'exists';
      await client.put(`/hooks/${hook.id}`, {
        url,
        ...TRIGGERS,
        ...(tokenless && { token: secret }),
      });
      return 'updated';
    },
  } satisfies Partial<IssueProvider>;
}
