<script lang="ts">
import IterationCw from "@lucide/svelte/icons/iteration-cw";
import Milestone from "@lucide/svelte/icons/milestone";
import { formatPoints, isClosedCategory, type StatusCategory } from "@tail/domain";
import DueDate from "./DueDate.svelte";

let {
  issue,
  showMilestone = true,
  showCycle = true,
}: {
  issue: {
    status: { category: StatusCategory };
    milestone: { title: string } | null;
    dueDate: string | null;
    estimate: number | null;
    cycle?: { number: number } | null;
  };
  showMilestone?: boolean;
  showCycle?: boolean;
} = $props();
const cycle = $derived(showCycle ? (issue.cycle ?? null) : null);
</script>

{#if (showMilestone && issue.milestone) || cycle || issue.dueDate || issue.estimate !== null}
  <span class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-foreground-muted">
    {#if showMilestone && issue.milestone}
      <span
        class="inline-flex min-w-0 items-center gap-1"
        title="Milestone {issue.milestone.title}"
      >
        <Milestone size={12} aria-hidden="true" />
        <span class="max-w-32 truncate">{issue.milestone.title}</span>
      </span>
    {/if}
    {#if cycle}
      <span class="inline-flex items-center gap-1 whitespace-nowrap" title="Cycle {cycle.number}">
        <IterationCw size={12} aria-hidden="true" />
        Cycle {cycle.number}
      </span>
    {/if}
    {#if issue.dueDate}
      <DueDate dueDate={issue.dueDate} closed={isClosedCategory(issue.status.category)} />
    {/if}
    {#if issue.estimate !== null}
      <span class="rounded-sm bg-secondary px-1.5 tabular-nums whitespace-nowrap" title="Estimate">
        {formatPoints(issue.estimate)}
      </span>
    {/if}
  </span>
{/if}
