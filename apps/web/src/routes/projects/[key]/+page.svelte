<script lang="ts">
import { Button, toast } from '@sivir-ui/svelte';
import { allowed } from '#lib/access.ts';
import EmptyState from '#lib/components/EmptyState.svelte';
import FilterBar from '#lib/components/FilterBar.svelte';
import IssueRow from '#lib/components/IssueRow.svelte';
import { activeFilterCount, filtersToSearch } from '#lib/filters.ts';
import { whenVisible } from '#lib/infinite-scroll.ts';
import { fetchMore, fetchPages } from '#lib/load-more.ts';
import { appendPage } from '#lib/paging.ts';
import type { PageData } from './$types';

type Issue = PageData['issues'][number];
type Loaded = { base: PageData; issues: Issue[]; cursor: number | null };

let { data }: { data: PageData } = $props();
const base = $derived(`/projects/${data.project.key}`);
const filtered = $derived(activeFilterCount(data.filters) > 0);
const search = $derived(filtersToSearch(data.filters));

let loaded = $state<Loaded | null>(null);
let loading = $state(false);

const extra = $derived(
  loaded && filtersToSearch(loaded.base.filters) === search && data.cursor !== null ? loaded : null,
);
const issues = $derived(
  extra
    ? appendPage(
        data.issues,
        data.filters.sort === 'due'
          ? extra.issues
          : extra.issues.filter((issue) => issue.number < (data.cursor ?? 0)),
      )
    : data.issues,
);
const cursor = $derived(extra ? extra.cursor : data.cursor);

$effect(() => {
  const current = data;
  if (!extra || extra.base === current) return;
  const { length } = extra.issues;
  void fetchPages<Issue>(search, current.cursor, length).then((result) => {
    if (data !== current || result.kind === 'failed') return;
    loaded = { base: current, issues: result.issues, cursor: result.cursor };
  });
});

async function more() {
  if (loading || cursor === null) return;
  const from = data;
  loading = true;
  const result = await fetchMore<Issue>(search, cursor);
  loading = false;
  if (from !== data) return;
  if (result.kind === 'failed') {
    toast.error("Couldn't load more issues", { description: result.message });
    return;
  }
  loaded = {
    base: from,
    issues: appendPage(extra?.issues ?? [], result.issues),
    cursor: result.cursor,
  };
}
</script>

<svelte:head><title>Issues · {data.project.name} · Tail</title></svelte:head>

<FilterBar
  filters={data.filters}
  members={data.members}
  labels={data.labels}
  milestones={data.milestones}
  cycles={data.cycleSettings.enabled ? data.cycles : []}
  statuses={data.statuses}
/>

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
