<script lang="ts">
import { Progress } from "@sivir-ui/svelte";
import { formatPoints, type Progress as MilestoneProgress } from "@tail/domain";

let { progress }: { progress: MilestoneProgress } = $props();

const percent = $derived(
  progress.total === 0 ? 0 : Math.round((progress.closed / progress.total) * 100),
);
</script>

<div class="flex min-w-0 flex-col gap-1.5">
  <Progress value={progress.closed} max={progress.total} />
  <p class="flex flex-wrap gap-x-3 text-foreground-muted tabular-nums">
    <span data-progress="issues">
      {progress.closed} of {progress.total} {progress.total === 1 ? "issue" : "issues"} closed
      {#if progress.total > 0}<span>({percent}%)</span>{/if}
    </span>
    {#if progress.points}
      <span data-progress="points">
        {formatPoints(progress.points.closed)} of {formatPoints(progress.points.total)} done
      </span>
    {/if}
  </p>
</div>
