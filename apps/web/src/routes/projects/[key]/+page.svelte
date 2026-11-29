<script lang="ts">
import { Button, Card } from '@sivir-ui/svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import StatusBadge from '#lib/components/StatusBadge.svelte';
import { formatDate } from '#lib/issues.ts';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();
const base = $derived(`/projects/${data.project.key}`);
</script>

<svelte:head><title>{data.project.name} · Tail</title></svelte:head>

<PageHeader title={data.project.name} subtitle={data.project.description || data.project.key}>
  {#snippet actions()}
    <Button href="{base}/issues/new">New issue</Button>
  {/snippet}
</PageHeader>

<nav class="mb-4 flex gap-2" aria-label="Issue state">
  <Button href={base} size="sm" variant={data.state === 'open' ? 'secondary' : 'ghost'}>Open</Button>
  <Button href="{base}?state=closed" size="sm" variant={data.state === 'closed' ? 'secondary' : 'ghost'}>
    Closed
  </Button>
</nav>

<Card.Root>
  {#if data.issues.length === 0}
    <Card.Content>
      <p class="text-foreground-muted">No {data.state} issues.</p>
    </Card.Content>
  {:else}
    <ul class="divide-y divide-border">
      {#each data.issues as issue (issue.id)}
        <li>
          <a href="{base}/issues/{issue.number}" class="flex items-center gap-3 px-4 py-3 hover:bg-secondary">
            <span class="shrink-0 whitespace-nowrap font-mono text-foreground-muted">{issue.key}</span>
            <span class="min-w-0 flex-1 truncate">{issue.title}</span>
            <StatusBadge status={issue.status} />
            <span class="hidden text-foreground-muted sm:inline">{formatDate(issue.createdAt)}</span>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</Card.Root>
