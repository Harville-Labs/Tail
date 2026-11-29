<script lang="ts">
import { Badge, Button, Card, CopyButton, Input } from '@sivir-ui/svelte';
import { untrack } from 'svelte';
import FormCheckbox from '#lib/components/FormCheckbox.svelte';
import FormError from '#lib/components/FormError.svelte';
import FormSelect from '#lib/components/FormSelect.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import { budgetText, IMPORT_SCOPE_OPTIONS, webhookNotice } from '#lib/integrations.ts';
import { formatDate } from '#lib/issues.ts';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();

const now = new Date();
const TONE = {
  success: 'text-success',
  warning: 'text-warning',
  neutral: 'text-muted-foreground',
} as const;
const SCOPE_LABEL = {
  open: 'open issues',
  since: 'issues updated since',
  all: 'all issues',
} as const;
let importScope = $state<string>(untrack(() => form?.values?.importScope) || 'open');

const STATUS = {
  active: { label: 'Syncing', variant: 'success' },
  paused: { label: 'Paused', variant: 'secondary' },
  error: { label: 'Stopped', variant: 'error' },
} as const;

const PROVIDERS = {
  github: {
    name: 'GitHub',
    repoLabel: 'Repository',
    repoPlaceholder: 'owner/name',
    tokenLabel: 'Fine-grained personal access token',
    baseUrlLabel: 'API URL',
    baseUrlPlaceholder: 'https://api.github.com',
    baseUrlDescription:
      'Only for GitHub Enterprise Server, like https://github.example.com/api/v3.',
    docs: 'docs/integrations/github.md',
  },
  gitlab: {
    name: 'GitLab',
    repoLabel: 'Project path',
    repoPlaceholder: 'group/project',
    tokenLabel: 'Project access token',
    baseUrlLabel: 'GitLab URL',
    baseUrlPlaceholder: 'https://gitlab.com',
    baseUrlDescription: 'Only for self-managed GitLab, like https://gitlab.example.com.',
    docs: 'docs/integrations/gitlab.md',
  },
} as const;

const providerOptions = [
  { value: 'github', label: 'GitHub' },
  { value: 'gitlab', label: 'GitLab' },
] as const;

let provider = $state<string>(untrack(() => form?.values?.provider) || 'github');
const chosen = $derived(provider === 'gitlab' ? PROVIDERS.gitlab : PROVIDERS.github);
</script>

<svelte:head><title>Integrations · {data.project.name} · Tail</title></svelte:head>

<PageHeader title="Integrations" subtitle={data.project.name} />

<div class="flex max-w-3xl flex-col gap-6">
  <FormError message={form?.message} />

  {#each data.integrations as integration (integration.id)}
    <Card.Root>
      <Card.Header>
        <div class="flex flex-wrap items-center gap-3">
          <Card.Title>{PROVIDERS[integration.provider].name} · {integration.repo}</Card.Title>
          <Badge variant={STATUS[integration.status].variant}>{STATUS[integration.status].label}</Badge>
        </div>
        <Card.Description>
          {integration.baseUrl} ·
          {integration.lastPolledAt ? `last checked ${formatDate(integration.lastPolledAt)}` : 'not checked yet'} ·
          imports {SCOPE_LABEL[integration.importScope]}{integration.importSince ? ` ${formatDate(integration.importSince)}` : ''}
        </Card.Description>
      </Card.Header>
      <Card.Content class="flex flex-col gap-4">
        {#if integration.lastError}
          <p class="text-sm text-error" role="status">Last error: {integration.lastError}</p>
        {/if}
        {#if integration.status === 'error'}
          <form method="POST" action="?/resume" class="flex flex-wrap items-center gap-3">
            <input type="hidden" name="id" value={integration.id} />
            <p class="text-sm">Sync is stopped. Save a new token below, or resume once the problem is fixed.</p>
            <Button type="submit" variant="secondary">Resume</Button>
          </form>
        {/if}
        {@const notice = webhookNotice(integration.webhook, integration.provider, now)}
        <div class="flex flex-col gap-1 text-sm" role="status">
          <p class={TONE[notice.tone]}>{notice.text}</p>
          {#if notice.steps.length > 0}
            <ol class="list-decimal pl-5 text-muted-foreground">
              {#each notice.steps as step (step)}<li>{step}</li>{/each}
            </ol>
          {/if}
          {#if budgetText(integration.rateLimit, now)}
            <p class="text-muted-foreground">{budgetText(integration.rateLimit, now)}</p>
          {/if}
        </div>
        <div class="flex flex-wrap gap-2">
          <form method="POST" action="?/resync">
            <input type="hidden" name="id" value={integration.id} />
            <Button type="submit" variant="secondary">Resync now</Button>
          </form>
          <form method="POST" action="?/resync">
            <input type="hidden" name="id" value={integration.id} />
            <input type="hidden" name="full" value="true" />
            <Button type="submit" variant="ghost">Full resync</Button>
          </form>
        </div>
        <div class="flex items-end gap-2">
          <Input class="flex-1" label="Webhook URL" readonly value={integration.webhookUrl} />
          <CopyButton text={integration.webhookUrl} label="Copy webhook URL" />
        </div>
        <div class="flex items-end gap-2">
          <Input class="flex-1" label="Webhook secret" readonly type="password" value={integration.webhookSecret} />
          <CopyButton text={integration.webhookSecret} label="Copy webhook secret" />
        </div>
        <form method="POST" action="?/update" class="flex flex-col gap-3">
          <input type="hidden" name="id" value={integration.id} />
          <Input
            label="New token"
            name="token"
            type="password"
            autocomplete="off"
            description="Leave empty to keep the current token. A new token restarts a stopped integration."
          />
          <FormCheckbox
            label="Create issues made in Tail on {PROVIDERS[integration.provider].name} too"
            name="pushNewIssues"
            checked={integration.pushNewIssues}
          />
          <FormCheckbox label="Pause sync" name="paused" checked={integration.status === 'paused'} />
          <div class="flex gap-2">
            <Button type="submit" variant="secondary">Save</Button>
          </div>
        </form>
        <form method="POST" action="?/remove">
          <input type="hidden" name="id" value={integration.id} />
          <Button type="submit" variant="ghost">Remove integration</Button>
        </form>
      </Card.Content>
    </Card.Root>
  {/each}

  <Card.Root>
    <Card.Header>
      <Card.Title>Connect a repository</Card.Title>
      <Card.Description>
        Issues, labels, open or closed state, and comments sync both ways. See {chosen.docs} for the token it needs.
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <form method="POST" action="?/create" class="flex flex-col gap-4">
        <FormSelect label="Provider" name="provider" options={providerOptions} bind:value={provider} />
        <Input
          label={chosen.repoLabel}
          name="repo"
          required
          placeholder={chosen.repoPlaceholder}
          value={form?.values?.repo ?? ''}
        />
        <Input label={chosen.tokenLabel} name="token" type="password" required autocomplete="off" />
        <Input
          label={chosen.baseUrlLabel}
          name="baseUrl"
          placeholder={chosen.baseUrlPlaceholder}
          description={chosen.baseUrlDescription}
          value={form?.values?.baseUrl ?? ''}
        />
        <FormSelect label="Import" name="importScope" options={IMPORT_SCOPE_OPTIONS} bind:value={importScope} />
        {#if importScope === 'since'}
          <Input
            label="Updated since"
            name="importSince"
            type="date"
            required
            value={form?.values?.importSince ?? ''}
          />
        {/if}
        <FormCheckbox label="Create issues made in Tail on {chosen.name} too" name="pushNewIssues" />
        <div><Button type="submit">Connect</Button></div>
      </form>
    </Card.Content>
  </Card.Root>
</div>
