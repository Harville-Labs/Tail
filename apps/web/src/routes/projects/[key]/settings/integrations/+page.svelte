<script lang="ts">
import { Badge, Button, Card, CopyButton, Input } from '@sivir-ui/svelte';
import FormCheckbox from '#lib/components/FormCheckbox.svelte';
import FormError from '#lib/components/FormError.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import { formatDate } from '#lib/issues.ts';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();

const STATUS = {
  active: { label: 'Syncing', variant: 'success' },
  paused: { label: 'Paused', variant: 'secondary' },
  error: { label: 'Stopped', variant: 'error' },
} as const;
</script>

<svelte:head><title>Integrations · {data.project.name} · Tail</title></svelte:head>

<PageHeader title="Integrations" subtitle={data.project.name} />

<div class="flex max-w-3xl flex-col gap-6">
  <FormError message={form?.message} />

  {#each data.integrations as integration (integration.id)}
    <Card.Root>
      <Card.Header>
        <div class="flex flex-wrap items-center gap-3">
          <Card.Title>GitHub · {integration.repo}</Card.Title>
          <Badge variant={STATUS[integration.status].variant}>{STATUS[integration.status].label}</Badge>
        </div>
        <Card.Description>
          {integration.baseUrl} ·
          {integration.lastPolledAt ? `last checked ${formatDate(integration.lastPolledAt)}` : 'not checked yet'}
        </Card.Description>
      </Card.Header>
      <Card.Content class="flex flex-col gap-4">
        {#if integration.lastError}
          <p class="text-sm text-error" role="status">Last error: {integration.lastError}</p>
        {/if}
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
            description="Leave empty to keep the current token. Saving restarts a stopped integration."
          />
          <FormCheckbox
            label="Create issues made in Tail on GitHub too"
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
      <Card.Title>Connect a GitHub repository</Card.Title>
      <Card.Description>
        Issues, labels, open or closed state, and comments sync both ways. See docs/integrations/github.md for the token permissions.
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <form method="POST" action="?/create" class="flex flex-col gap-4">
        <Input label="Repository" name="repo" required placeholder="owner/name" value={form?.values?.repo ?? ''} />
        <Input
          label="Fine-grained personal access token"
          name="token"
          type="password"
          required
          autocomplete="off"
        />
        <Input
          label="API URL"
          name="baseUrl"
          placeholder="https://api.github.com"
          description="Only for GitHub Enterprise Server, like https://github.example.com/api/v3."
          value={form?.values?.baseUrl ?? ''}
        />
        <FormCheckbox label="Create issues made in Tail on GitHub too" name="pushNewIssues" />
        <div><Button type="submit">Connect</Button></div>
      </form>
    </Card.Content>
  </Card.Root>
</div>
