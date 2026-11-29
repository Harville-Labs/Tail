<script lang="ts">
import { Button } from '@sivir-ui/svelte';
import { allowed } from '#lib/access.ts';
import EmptyState from '#lib/components/EmptyState.svelte';
import FilterBar from '#lib/components/FilterBar.svelte';
import IssueRow from '#lib/components/IssueRow.svelte';
import { activeFilterCount } from '#lib/filters.ts';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();
const base = $derived(`/projects/${data.project.key}`);
const filtered = $derived(activeFilterCount(data.filters) > 0);
</script>

<svelte:head><title>Issues · {data.project.name} · Tail</title></svelte:head>

<FilterBar filters={data.filters} members={data.members} labels={data.labels} />

<div class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]">
  {#if data.issues.length === 0}
    {#if filtered}
      <EmptyState title="No issues match these filters" description="Clear a filter or search for different words." />
    {:else}
      <EmptyState
        title="No {data.filters.state === 'all' ? '' : data.filters.state} issues"
        description="Issues filed here, from the API, intake forms, or synced repositories show up in this list."
      >
        {#snippet action()}
          {#if allowed(data.project.role, 'issue.create')}
            <Button href="{base}/issues/new">New issue</Button>
          {/if}
        {/snippet}
      </EmptyState>
    {/if}
  {:else}
    <ul class="divide-y divide-border">
      {#each data.issues as issue (issue.id)}
        <li><IssueRow {issue} href="{base}/issues/{issue.number}" /></li>
      {/each}
    </ul>
  {/if}
</div>
{#if data.more}
  <p class="mt-3 text-foreground-muted">Showing the 200 newest matches. Narrow the filters to see older issues.</p>
{/if}
