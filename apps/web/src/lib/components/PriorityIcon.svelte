<script lang="ts">
import type { IssuePriority } from "@tail/domain";
import { PRIORITY_LABELS } from "#lib/issues.ts";

let { priority, label = false }: { priority: IssuePriority; label?: boolean } = $props();
const bars = $derived({ none: 0, low: 1, medium: 2, high: 3, urgent: 3 }[priority]);
</script>

<span
  class="inline-flex shrink-0 items-center gap-1.5 text-foreground-muted"
  title={PRIORITY_LABELS[priority]}
>
  <svg viewBox="0 0 14 14" class="size-3.5" aria-hidden="true">
    {#if priority === "urgent"}
      <rect x="1" y="1" width="12" height="12" rx="3" fill="var(--color-priority-urgent)" />
      <path
        d="M7 3.8v4M7 9.6v.6"
        stroke="var(--color-card)"
        stroke-width="1.6"
        stroke-linecap="round"
      />
    {:else if priority === "none"}
      <path
        d="M2.5 7h2M6 7h2M9.5 7h2"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      />
    {:else}
      {#each [0, 1, 2] as i (i)}
        <rect
          x={1.5 + i * 4}
          y={9 - i * 3}
          width="3"
          height={3 + i * 3}
          rx="1"
          fill={i < bars
            ? priority === "high"
              ? "var(--color-priority-high)"
              : "currentColor"
            : "var(--color-border-strong)"}
        />
      {/each}
    {/if}
  </svg>
  {#if label}<span class="text-foreground">{PRIORITY_LABELS[priority]}</span>{:else}<span
      class="sr-only"
    >
      {PRIORITY_LABELS[priority]}
    </span>{/if}
</span>
