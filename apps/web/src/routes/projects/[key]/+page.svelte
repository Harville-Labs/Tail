<script lang="ts">
import { Button, toast } from '@sivir-ui/svelte';
import { allowed } from '#lib/access.ts';
import EmptyState from '#lib/components/EmptyState.svelte';
import FilterBar from '#lib/components/FilterBar.svelte';
import IssueRow from '#lib/components/IssueRow.svelte';
import { activeFilterCount, filtersToSearch } from '#lib/filters.ts';
import { whenVisible } from '#lib/infinite-scroll.ts';
import { fetchMore } from '#lib/load-more.ts';
import { appendPage } from '#lib/paging.ts';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();
const base = $derived(`/projects/${data.project.key}`);
const filtered = $derived(activeFilterCount(data.filters) > 0);

let issues = $derived(data.issues);
let cursor = $derived(data.cursor);
let loading = $state(false);

async function more() {
  if (loading || cursor === null) return;
  const from = data;
  loading = true;
  const result = await fetchMore<(typeof data.issues)[number]>(
    filtersToSearch(from.filters),
    cursor,
  );
  loading = false;
  if (from !== data) return;
  if (result.kind === 'failed') {
    toast.error("Couldn't load more issues", { description: result.message });
    return;
  }
  issues = appendPage(issues, result.issues);
  cursor = result.cursor;
}
</script>

<svelte:head><title>Issues · {data.project.name} · Tail</title></svelte:head>

<FilterBar filters={data.filters} members={data.members} labels={data.labels} />

<div class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]">
  {#if issues.length === 0}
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
      {#each issues as issue (issue.id)}
        <li><IssueRow {issue} href="{base}/issues/{issue.number}" /></li>
      {/each}
    </ul>
  {/if}
</div>
{#if issues.length > 0}
  <div class="mt-3 flex flex-wrap items-center gap-3">
    <p class="text-foreground-muted tabular-nums" aria-live="polite">
      Showing {issues.length} of {data.total} {data.total === 1 ? 'issue' : 'issues'}
    </p>
    {#if cursor !== null}
      {#key cursor}
        <div {@attach whenVisible(more)}>
          <Button variant="outline" size="sm" {loading} onclick={more}>Load more</Button>
        </div>
      {/key}
    {/if}
  </div>
{/if}
