<script lang="ts">
import { Button, toast } from "@sivir-ui/svelte";
import {
  activeFilterCount,
  filtersToSearch,
  MY_ISSUE_VIEW_LABELS,
  MY_ISSUE_VIEWS,
  type MyIssueView,
} from "@tail/domain";
import EmptyState from "#lib/components/EmptyState.svelte";
import FilterBar from "#lib/components/FilterBar.svelte";
import IssueRow from "#lib/components/IssueRow.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import TabNav from "#lib/components/TabNav.svelte";
import ViewsControl from "#lib/components/ViewsControl.svelte";
import { whenVisible } from "#lib/infinite-scroll.ts";
import { issueHref } from "#lib/issues.ts";
import { fetchMore } from "#lib/load-more.ts";
import { appendPage } from "#lib/paging.ts";
import type { PageData } from "./$types";

type Issue = PageData["issues"][number];
type Loaded = { base: PageData; issues: Issue[]; cursor: string | null };

const EMPTY: Record<MyIssueView, string> = {
  assigned: "Issues assigned to you in any of your projects show up here.",
  reported: "Issues you file in any of your projects show up here.",
  subscribed: "Issues you watch or are mentioned on show up here.",
  recent:
    "Issues you’re assigned, reported, watch, were mentioned on, or commented on show up here, most recently updated first.",
};

let { data }: { data: PageData } = $props();

const search = $derived(filtersToSearch(data.filters));
const filtered = $derived(activeFilterCount(data.filters) > 0);
const tabs = $derived(MY_ISSUE_VIEWS.map((view) => ({
  href: `/my-issues/${view}${search}`,
  label: MY_ISSUE_VIEW_LABELS[view],
  active: view === data.view,
})));

let loaded = $state<Loaded | null>(null);
let loading = $state(false);
const extra = $derived(loaded?.base === data ? loaded : null);
const issues = $derived(extra ? appendPage(data.issues, extra.issues) : data.issues);
const cursor = $derived(extra ? extra.cursor : data.cursor);

async function more() {
  if (loading || cursor === null) return;
  const from = data;
  loading = true;
  const result = await fetchMore<Issue, string>(search, cursor);
  loading = false;
  if (from !== data) return;
  if (result.kind === "failed") {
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

<svelte:head><title>{MY_ISSUE_VIEW_LABELS[data.view]} · My issues · Tail</title></svelte:head>

<PageHeader title="My issues" subtitle="Across every project you belong to." />

<div class="mb-4">
  <TabNav label="My issues" {tabs} />
</div>

<FilterBar
  filters={data.filters}
  members={[]}
  labels={data.labels}
  showStatus={false}
  showAssignee={false}
  showPlanning={false}
>
  {#snippet leading()}
    <ViewsControl views={data.views} activeView={data.activeView} canShare={false} />
  {/snippet}
</FilterBar>

<div
  class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
>
  {#if issues.length === 0}
    {#if filtered}
      <EmptyState
        title="No issues match these filters"
        description="Clear a filter or search for different words."
      />
    {:else}
      <EmptyState title="Nothing here yet" description={EMPTY[data.view]} />
    {/if}
  {:else}
    <ul class="divide-y divide-border">
      {#each issues as issue (issue.id)}
        <li><IssueRow {issue} href={issueHref(issue.key)} /></li>
      {/each}
    </ul>
  {/if}
</div>
{#if cursor !== null}
  <div class="mt-3">
    {#key cursor}
      <div {@attach whenVisible(more)}>
        <Button variant="outline" size="sm" {loading} onclick={more}>Load more</Button>
      </div>
    {/key}
  </div>
{/if}
