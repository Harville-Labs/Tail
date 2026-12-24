<script lang="ts">
import ArrowDownUp from "@lucide/svelte/icons/arrow-down-up";
import Search from "@lucide/svelte/icons/search";
import X from "@lucide/svelte/icons/x";
import { Button, DropdownMenu, Input } from "@sivir-ui/svelte";
import {
  activeFilterCount,
  type CycleFilter,
  cycleLabel,
  type DueFilter,
  EMPTY_FILTERS,
  filtersToSearch,
  type IssueFilters,
  type IssuePriority,
  type IssueSort,
  type IssueState,
  type IssueType,
  type ProjectStatus,
  type Shape,
  type StatusId,
} from "@tail/domain";
import type { Snippet } from "svelte";
import { DUE_LABELS, SHAPE_OPTIONS, toggle } from "#lib/filters.ts";
import { PRIORITY_OPTIONS, statusOptions, TYPE_OPTIONS } from "#lib/issues.ts";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import FilterMenu from "./FilterMenu.svelte";

let {
  filters,
  members,
  labels,
  milestones = [],
  cycles = [],
  statuses = [],
  showState = true,
  showStatus = true,
  showAssignee = true,
  showPlanning = true,
  leading,
}: {
  filters: IssueFilters;
  statuses?: readonly ProjectStatus[];
  members: { userId: string; name: string }[];
  labels: { name: string }[];
  milestones?: readonly { title: string }[];
  /** The project's cycles; empty hides the Cycle filter, as when cycles are off. */
  cycles?: readonly { number: number; name: string }[];
  showState?: boolean;
  showStatus?: boolean;
  showAssignee?: boolean;
  showPlanning?: boolean;
  /** Controls at the start of the search row, such as the Views menu. */
  leading?: Snippet;
} = $props();

let query = $derived(filters.q);
let timer: ReturnType<typeof setTimeout> | undefined;

function apply(next: IssueFilters) {
  clearTimeout(timer);
  void goto(`${page.url.pathname}${filtersToSearch(next, page.url.searchParams)}`, {
    replace: true,
    reset: false,
  });
}

function search(value: string) {
  clearTimeout(timer);
  timer = setTimeout(() => apply({ ...filters, q: value.trim() }), 250);
}

const assigneeOptions = $derived([
  { value: "none", label: "Unassigned" },
  ...members.map((m) => ({ value: m.userId, label: m.name })),
]);
const labelOptions = $derived(labels.map((l) => ({ value: l.name, label: l.name })));
const milestoneOptions = $derived([
  { value: "none", label: "No milestone" },
  ...milestones.map((m) => ({ value: m.title, label: m.title })),
]);
const cycleOptions = $derived([
  { value: "current", label: "Current cycle" },
  { value: "none", label: "No cycle" },
  ...cycles.map((c) => ({ value: String(c.number), label: cycleLabel(c) })),
]);
const cycleValue = (value: string): CycleFilter =>
  value === "current" || value === "none" ? value : Number(value);
const dueOptions = Object.entries(DUE_LABELS).map(([value, label]) => ({ value, label }));
const sorts: { value: IssueSort; label: string }[] = [
  { value: "number", label: "Newest" },
  { value: "due", label: "Due date" },
];
const states: { value: IssueState; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];
const count = $derived(activeFilterCount(filters));
</script>

<div class="mb-4 flex flex-col gap-3">
  <div class="flex flex-wrap items-center gap-2">
    {@render leading?.()}
    <div class="min-w-0 flex-1 basis-56">
      <Input
        data-search
        type="search"
        aria-label="Search issues"
        placeholder="Search issues"
        value={query}
        oninput={(e) => search(e.currentTarget.value)}
        onkeydown={(e) => {
          if (e.key === "Enter") apply({ ...filters, q: e.currentTarget.value.trim() });
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      >
        {#snippet leading()}<Search size={14} aria-hidden="true" />{/snippet}
        {#snippet trailing()}<kbd>/</kbd>{/snippet}
      </Input>
    </div>
    {#if showState}
      <div role="group" aria-label="Open or closed" class="flex rounded-md bg-secondary p-0.5">
        {#each states as state (state.value)}
          <button
            type="button"
            aria-pressed={filters.state === state.value}
            class="rounded-[var(--radius-sm)] px-2.5 py-[4.5px] transition-colors duration-[var(--motion-duration-hover)] active:scale-[0.97] {filters.state ===
            state.value
              ? 'bg-card text-foreground shadow-[var(--elevation-1)]'
              : 'text-foreground-muted hover:text-foreground'}"
            onclick={() => apply({ ...filters, state: state.value })}
          >
            {state.label}
          </button>
        {/each}
      </div>
    {/if}
  </div>
  <div
    class="-mx-1 flex items-center gap-1 overflow-x-auto px-1 py-1 -my-1 [&>*]:shrink-0 md:flex-wrap md:overflow-visible"
  >
    {#if showStatus}
      <FilterMenu
        label="Status"
        options={statusOptions(statuses)}
        selected={filters.status}
        onchange={(v) => apply({ ...filters, status: toggle(filters.status, v as StatusId) })}
      />
    {/if}
    <FilterMenu
      label="Priority"
      options={PRIORITY_OPTIONS}
      selected={filters.priority}
      onchange={(v) =>
        apply({ ...filters, priority: toggle(filters.priority, v as IssuePriority) })}
    />
    <FilterMenu
      label="Type"
      options={TYPE_OPTIONS}
      selected={filters.type}
      onchange={(v) => apply({ ...filters, type: toggle(filters.type, v as IssueType) })}
    />
    {#if showAssignee}
      <FilterMenu
        label="Assignee"
        options={assigneeOptions}
        selected={filters.assignee ? [filters.assignee] : []}
        onchange={(v) => apply({ ...filters, assignee: filters.assignee === v ? null : v })}
      />
    {/if}
    <FilterMenu
      label="Label"
      options={labelOptions}
      selected={filters.label ? [filters.label] : []}
      onchange={(v) => apply({ ...filters, label: filters.label === v ? null : v })}
    />
    {#if showPlanning}
      <FilterMenu
        label="Milestone"
        options={milestoneOptions}
        selected={filters.milestone ? [filters.milestone] : []}
        onchange={(v) => apply({ ...filters, milestone: filters.milestone === v ? null : v })}
      />
      {#if cycles.length}
        <FilterMenu
          label="Cycle"
          named
          options={cycleOptions}
          selected={filters.cycle === null ? [] : [String(filters.cycle)]}
          onchange={(v) =>
            apply({ ...filters, cycle: String(filters.cycle) === v ? null : cycleValue(v) })}
        />
      {/if}
      <FilterMenu
        label="Due"
        options={dueOptions}
        selected={filters.due ? [filters.due] : []}
        onchange={(v) => apply({ ...filters, due: filters.due === v ? null : (v as DueFilter) })}
      />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          variant={filters.sort === "number" ? "ghost" : "secondary"}
          size="sm"
          class="gap-1"
        >
          <ArrowDownUp size={14} aria-hidden="true" />
          {sorts.find((s) => s.value === filters.sort)?.label}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content>
          <DropdownMenu.Label>Sort by</DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={filters.sort}
            onValueChange={(v) => apply({ ...filters, sort: v === "due" ? "due" : "number" })}
          >
            {#each sorts as sort (sort.value)}
              <DropdownMenu.RadioItem value={sort.value}>{sort.label}</DropdownMenu.RadioItem>
            {/each}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
    <FilterMenu
      label="Hierarchy"
      options={SHAPE_OPTIONS}
      selected={filters.shape}
      onchange={(v) => apply({ ...filters, shape: toggle(filters.shape, v as Shape) })}
    />
    {#if count > 0}
      <Button
        variant="ghost"
        size="sm"
        class="gap-1 text-foreground-muted"
        onclick={() => apply({ ...EMPTY_FILTERS, state: filters.state, sort: filters.sort })}
      >
        <X size={14} aria-hidden="true" />
        Clear {count === 1 ? "filter" : `${count} filters`}
      </Button>
    {/if}
  </div>
</div>
