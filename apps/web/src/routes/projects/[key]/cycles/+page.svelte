<script lang="ts">
import { cycleLabel } from "@tail/domain";
import { allowed } from "#lib/access.ts";
import EmptyState from "#lib/components/EmptyState.svelte";
import MilestoneProgress from "#lib/components/MilestoneProgress.svelte";
import { cycleDates, cycleWhen } from "#lib/cycles.ts";
import type { PageData } from "./$types";

let { data }: { data: PageData } = $props();
const base = $derived(`/projects/${data.project.key}/cycles`);
const groups = $derived(
  [
    { state: "current", title: "Current", cycles: data.list.filter((c) => c.state === "current") },
    {
      state: "upcoming",
      title: "Upcoming",
      cycles: data.list.filter((c) => c.state === "upcoming"),
    },
    {
      state: "past",
      title: "Past",
      cycles: data.list.filter((c) => c.state === "past").reverse(),
    },
  ].filter((group) => group.cycles.length > 0),
);
const inCooldown = $derived(!data.list.some((c) => c.state === "current"));
</script>

<svelte:head><title>Cycles · {data.project.name} · Tail</title></svelte:head>

<div class="flex flex-col gap-6">
  {#if inCooldown}
    <div
      class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
    >
      <EmptyState
        title="No cycle is running today"
        description={allowed(data.project.role, "cycle.manage")
          ? "This is a cooldown between cycles. The next one starts on its first day; change the cooldown in Settings → Cycles."
          : "This is a cooldown between cycles. The next one starts on its first day."}
      />
    </div>
  {/if}
  {#each groups as group (group.state)}
    <section aria-labelledby="cycles-{group.state}" class="flex flex-col gap-2">
      <h2 id="cycles-{group.state}" class="font-medium text-foreground-muted">
        {group.title} <span class="tabular-nums">{group.cycles.length}</span>
      </h2>
      <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3">
        {#each group.cycles as cycle (cycle.id)}
          <li
            class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
          >
            <a
              href="{base}/{cycle.number}"
              class="flex h-full flex-col gap-3 p-4 transition-colors duration-[var(--motion-duration-hover)] hover:bg-secondary/60"
            >
              <span class="flex min-w-0 flex-col gap-1">
                <span class="truncate font-medium">{cycleLabel(cycle)}</span>
                <span class="text-xs text-foreground-muted tabular-nums">
                  {cycleDates(cycle)} · {cycleWhen(cycle)}
                </span>
              </span>
              {#if cycle.stats}
                <span class="text-foreground-muted tabular-nums" data-cycle-stats>
                  {cycle.stats.completed.issues} of
                  {cycle.stats.scopeAtStart.issues + cycle.stats.added.issues}
                  completed · {cycle.stats.carriedOver.issues} carried over
                </span>
              {:else}
                <MilestoneProgress progress={cycle.progress} />
              {/if}
            </a>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</div>
