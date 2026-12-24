<script lang="ts">
import { Button, toast } from "@sivir-ui/svelte";
import {
  activeFilterCount,
  BULK_LIMIT,
  type BulkChanges,
  filtersToSearch,
  VIEW_PARAM,
} from "@tail/domain";
import type { BulkResult, DeletePlan } from "@tail/server";
import { onDestroy } from "svelte";
import { allowed } from "#lib/access.ts";
import BulkBar from "#lib/components/BulkBar.svelte";
import EmptyState from "#lib/components/EmptyState.svelte";
import FilterBar from "#lib/components/FilterBar.svelte";
import SelectableIssueRow from "#lib/components/SelectableIssueRow.svelte";
import ViewsControl from "#lib/components/ViewsControl.svelte";
import { whenVisible } from "#lib/infinite-scroll.ts";
import { fetchMore, fetchPages } from "#lib/load-more.ts";
import { appendPage } from "#lib/paging.ts";
import { submitAction } from "#lib/post-action.ts";
import {
  bulkTarget,
  EMPTY_SELECTION,
  extendTo,
  keepLoaded,
  type Selection,
  selectAllMatching,
  selectedCount,
  selectLoaded,
  toggleOne,
} from "#lib/selection.ts";
import { isTyping } from "#lib/shortcuts.ts";
import { toastFailure } from "#lib/toast-failure.ts";
import { invalidateAll } from "$app/navigation";
import { page } from "$app/state";
import type { PageData } from "./$types";

type Issue = PageData["issues"][number];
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
        data.filters.sort === "due"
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
    if (data !== current || result.kind === "failed") return;
    loaded = { base: current, issues: result.issues, cursor: result.cursor };
  });
});

let chosen = $state<Selection>(EMPTY_SELECTION);
const order = $derived(issues.map((issue) => issue.id));
const selection = $derived(keepLoaded(chosen, order));
const count = $derived(selectedCount(selection, data.total));
const selecting = $derived(count > 0);
const allLoaded = $derived(order.length > 0 && selection.ids.size === order.length);
let undoToast: number | undefined;

function select(id: string, extend: boolean) {
  chosen = extend ? extendTo(selection, order, id) : toggleOne(selection, id);
}

function onkeydown(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target as HTMLElement))
    return;
  if (event.key === "Escape" && selecting) {
    chosen = EMPTY_SELECTION;
    return;
  }
  if (event.key.toLowerCase() !== "x") return;
  const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
    "[data-issue-id]",
  );
  const id = row?.dataset.issueId;
  if (!id) return;
  event.preventDefault();
  select(id, event.shiftKey);
}

function filterQuery(): string {
  const params = new URLSearchParams(page.url.search);
  params.delete(VIEW_PARAM);
  return params.toString();
}

function targetFields(): Record<string, string> {
  const target = bulkTarget(selection, filterQuery());
  return "query" in target ? { query: target.query } : { ids: target.ids.join(",") };
}

function report(bulk: BulkResult, undoable: boolean) {
  if (undoToast !== undefined) toast.dismiss(undoToast);
  const show = bulk.changed === 0 && bulk.skipped > 0 ? toast.warning : toast.success;
  undoToast = show(bulk.message, {
    duration: 10_000,
    actions:
      undoable && bulk.bulkActionId
        ? [{ label: "Undo", callback: () => void undo(bulk.bulkActionId ?? "") }]
        : [],
  }).id;
}

async function apply(changes: BulkChanges) {
  const result = await submitAction("?/bulk", {
    ...targetFields(),
    changes: JSON.stringify(changes),
  });
  if (toastFailure(result, "The bulk edit did not apply") || result.type !== "success") return;
  chosen = EMPTY_SELECTION;
  await invalidateAll();
  report(result.data?.bulk as BulkResult, true);
}

async function deletePlan() {
  const result = await submitAction("?/deletePlan", targetFields());
  return result.type === "success" ? (result.data?.plan as DeletePlan) : null;
}

async function remove() {
  const result = await submitAction("?/bulkDelete", targetFields());
  if (toastFailure(result, "The issues were not deleted") || result.type !== "success") return;
  chosen = EMPTY_SELECTION;
  await invalidateAll();
  report(result.data?.bulk as BulkResult, false);
}

async function undo(id: string) {
  if (undoToast !== undefined) toast.dismiss(undoToast);
  undoToast = undefined;
  const result = await submitAction("?/undo", { id });
  if (toastFailure(result, "Undo did not work") || result.type !== "success") return;
  await invalidateAll();
  report(result.data?.bulk as BulkResult, false);
}

onDestroy(() => {
  if (undoToast !== undefined) toast.dismiss(undoToast);
});

async function more() {
  if (loading || cursor === null) return;
  const from = data;
  loading = true;
  const result = await fetchMore<Issue>(search, cursor);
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

<svelte:head><title>Issues · {data.project.name} · Tail</title></svelte:head>

<svelte:window {onkeydown} />

<FilterBar
  filters={data.filters}
  members={data.members}
  labels={data.labels}
  milestones={data.milestones}
  cycles={data.cycleSettings.enabled ? data.cycles : []}
  statuses={data.statuses}
>
  {#snippet leading()}
    <ViewsControl
      views={data.views}
      activeView={data.activeView}
      canShare={allowed(data.project.role, "view.manage_shared")}
    />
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
      <EmptyState
        title="No {data.filters.state === 'all' ? '' : data.filters.state} issues"
        description="Issues filed here, from the API, intake forms, or synced repositories show up in this list."
      >
        {#snippet action()}
          {#if allowed(data.project.role, "issue.create")}
            <Button href="{base}/issues/new">New issue</Button>
          {/if}
        {/snippet}
      </EmptyState>
    {/if}
  {:else}
    {#if selecting}
      <div
        class="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-foreground-muted"
      >
        <button
          type="button"
          class="underline-offset-2 hover:text-foreground hover:underline"
          onclick={() => (chosen = allLoaded ? EMPTY_SELECTION : selectLoaded(order))}
        >
          {allLoaded ? "Deselect all" : `Select all ${order.length} loaded`}
        </button>
        {#if selection.allMatching}
          <span>All {data.total} matching issues are selected.</span>
        {:else if allLoaded && data.total > order.length}
          {#if data.total > BULK_LIMIT}
            <span>
              {data.total} issues match. A bulk action changes at most
              {BULK_LIMIT.toLocaleString()}, so narrow the filters to select them all.
            </span>
          {:else}
            <button
              type="button"
              class="font-medium text-foreground underline-offset-2 hover:underline"
              onclick={() => (chosen = selectAllMatching(order))}
            >
              Select all {data.total} matching
            </button>
          {/if}
        {/if}
      </div>
    {/if}
    <ul class="divide-y divide-border">
      {#each issues as issue (issue.id)}
        <SelectableIssueRow
          {issue}
          href="{base}/issues/{issue.number}"
          {selecting}
          selected={selection.allMatching || selection.ids.has(issue.id)}
          onselect={(event) => select(issue.id, event.shiftKey)}
        />
      {/each}
    </ul>
  {/if}
</div>
{#if issues.length > 0}
  <div class="mt-3 flex flex-wrap items-center gap-3 {selecting ? 'pb-40 sm:pb-20' : ''}">
    <p class="text-foreground-muted tabular-nums" aria-live="polite">
      Showing {issues.length} of {data.total} {data.total === 1 ? "issue" : "issues"}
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
{#if selecting}
  <BulkBar
    {count}
    statuses={data.statuses}
    members={data.members}
    labels={data.labels}
    milestones={data.milestones}
    cycles={data.cycleSettings.enabled
      ? data.cycles.filter((c) => c.state !== "past" && !c.closedAt)
      : []}
    parentCandidates={issues[0]
      ? `${base}/issues/${issues[0].number}/candidates?scope=project`
      : null}
    canDelete={allowed(data.project.role, "issue.delete")}
    onapply={apply}
    loadDeletePlan={deletePlan}
    ondelete={remove}
    onclear={() => (chosen = EMPTY_SELECTION)}
  />
{/if}
