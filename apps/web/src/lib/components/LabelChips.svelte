<script lang="ts">
import { chipSummary } from "#lib/option-search.ts";
import LabelChip from "./LabelChip.svelte";

let {
  labels,
  max = 3,
  chipClass,
}: {
  labels: readonly { name: string; color?: string }[];
  /** How many chips show before the rest collapse into "+N". */
  max?: number;
  chipClass?: string;
} = $props();

const summary = $derived(chipSummary(labels, max));
</script>

{#each summary.shown as label (label.name)}
  <LabelChip name={label.name} color={label.color} class={chipClass} />
{/each}
{#if summary.hidden > 0}
  <span
    class="px-1 text-xs tabular-nums text-foreground-muted"
    title={labels
      .slice(max)
      .map((l) => l.name)
      .join(", ")}
  >
    +{summary.hidden}
  </span>
{/if}
