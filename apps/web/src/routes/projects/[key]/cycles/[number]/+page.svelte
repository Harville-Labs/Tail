<script lang="ts">
import ArrowLeft from "@lucide/svelte/icons/arrow-left";
import { Button, Input } from "@sivir-ui/svelte";
import {
  activeFilterCount,
  CATEGORY_LABELS,
  cycleLabel,
  EMPTY_FILTERS,
  filtersToSearch,
} from "@tail/domain";
import { allowed } from "#lib/access.ts";
import { issuesByCategory } from "#lib/board.ts";
import CycleBreakdown from "#lib/components/CycleBreakdown.svelte";
import CycleStats from "#lib/components/CycleStats.svelte";
import EmptyState from "#lib/components/EmptyState.svelte";
import FilterBar from "#lib/components/FilterBar.svelte";
import FormError from "#lib/components/FormError.svelte";
import IssueRow from "#lib/components/IssueRow.svelte";
import MilestoneProgress from "#lib/components/MilestoneProgress.svelte";
import { cycleDates, cycleWhen } from "#lib/cycles.ts";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const cycle = $derived(data.cycle);
const base = $derived(`/projects/${data.project.key}`);
const canManage = $derived(allowed(data.project.role, "cycle.manage"));
const groups = $derived(issuesByCategory(data.statuses, data.issues));
const filtered = $derived(activeFilterCount(data.filters) > 0);
const listHref = $derived(
  `${base}${filtersToSearch({
    ...EMPTY_FILTERS,
    state: "all",
    cycle: cycle.state === "current" ? "current" : cycle.number,
  })}`,
);
let renaming = $state(false);
let saving = $state(false);
</script>

<svelte:head><title>{cycleLabel(cycle)} · Cycles · {data.project.name} · Tail</title></svelte:head>

<a
  href="{base}/cycles"
  class="mb-4 inline-flex items-center gap-1 text-foreground-muted hover:text-foreground"
>
  <ArrowLeft size={14} aria-hidden="true" /> Cycles
</a>

<div class="flex flex-col gap-6">
  {#if renaming}
    <form
      method="POST"
      action="?/rename"
      class="flex max-w-lg flex-col gap-3"
      use:enhance={() => {
        saving = true;
        return async ({ result, update }) => {
          saving = false;
          if (result.type === "success") renaming = false;
          await update({ reset: false });
        };
      }}
    >
      <FormError message={form?.message} />
      <Input
        label="Name"
        name="name"
        maxlength={80}
        value={cycle.name}
        description="Optional. Cycle {cycle.number} keeps its number either way."
      />
      <div class="flex gap-2">
        <Button type="submit" loading={saving}>Save</Button>
        <Button type="button" variant="ghost" onclick={() => (renaming = false)}>Cancel</Button>
      </div>
    </form>
  {:else}
    <header class="flex flex-wrap items-start gap-4">
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h1 class="text-title font-semibold break-words">{cycleLabel(cycle)}</h1>
        <p class="text-foreground-muted tabular-nums">
          {cycleDates(cycle)} ·
          <span data-cycle-when class={cycle.state === "current" ? "text-foreground" : ""}>
            {cycleWhen(cycle)}
          </span>
        </p>
      </div>
      {#if canManage}
        <Button variant="ghost" size="sm" onclick={() => (renaming = true)}>
          {cycle.name ? "Rename" : "Name it"}
        </Button>
      {/if}
    </header>
  {/if}

  {#if cycle.stats}
    <section aria-labelledby="cycle-stats" class="flex flex-col gap-2">
      <h2 id="cycle-stats" class="font-medium">How it ended</h2>
      <CycleStats stats={cycle.stats} />
      <p class="text-foreground-muted">
        Open issues moved to the next cycle when this one ended. The issues below are the ones that
        stayed.
      </p>
    </section>
  {:else}
    <section aria-label="Progress" class="flex max-w-xl flex-col gap-2">
      <MilestoneProgress progress={cycle.progress} />
      <CycleBreakdown byCategory={cycle.progress.byCategory} />
    </section>
  {/if}

  <section aria-labelledby="cycle-issues" class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-3">
      <h2 id="cycle-issues" class="flex-1 font-medium">Issues</h2>
      <a href={listHref} class="text-primary underline-offset-2 hover:underline">
        Open in the issue list
      </a>
    </div>
    <FilterBar
      filters={data.filters}
      members={data.members}
      labels={data.labels}
      showState={false}
      showStatus={false}
      showPlanning={false}
    />
    {#if groups.length === 0}
      <div
        class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
      >
        {#if filtered}
          <EmptyState
            title="No issues match these filters"
            description="Clear a filter or search for different words."
          />
        {:else}
          <EmptyState
            title="No issues in this cycle"
            description="Add an issue from its page, or from Move to cycle on a board card."
          />
        {/if}
      </div>
    {/if}
    {#each groups as group (group.category)}
      <div class="flex flex-col gap-2" role="group" aria-labelledby="group-{group.category}">
        <h3 id="group-{group.category}" class="text-sm font-medium text-foreground-muted">
          {CATEGORY_LABELS[group.category]} <span class="tabular-nums">{group.issues.length}</span>
        </h3>
        <ul
          class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
        >
          {#each group.issues as issue (issue.id)}
            <li><IssueRow {issue} href="{base}/issues/{issue.number}" showCycle={false} /></li>
          {/each}
        </ul>
      </div>
    {/each}
    {#if data.more}
      <p class="text-foreground-muted">
        This cycle has more issues than fit here. <a
          href={listHref}
          class="text-primary underline-offset-2 hover:underline"
        >
          See them all in the issue list.
        </a>
      </p>
    {/if}
  </section>
</div>
