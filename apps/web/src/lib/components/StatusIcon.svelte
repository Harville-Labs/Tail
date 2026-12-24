<script lang="ts">
import type { StatusCategory } from "@tail/domain";

let {
  status,
  label = false,
}: { status: { name: string; category: StatusCategory; color: string }; label?: boolean } =
  $props();
const color = $derived(status.color);
</script>

<span class="inline-flex shrink-0 items-center gap-1.5" title={status.name}>
  <svg viewBox="0 0 14 14" class="size-3.5" aria-hidden="true">
    {#if status.category === "triage"}
      <circle
        cx="7"
        cy="7"
        r="5.5"
        fill="none"
        stroke={color}
        stroke-width="1.5"
        stroke-dasharray="2 2"
      />
    {:else if status.category === "backlog"}
      <circle
        cx="7"
        cy="7"
        r="5.5"
        fill="none"
        stroke={color}
        stroke-width="1.5"
        stroke-dasharray="1 2.4"
      />
    {:else if status.category === "canceled"}
      <circle cx="7" cy="7" r="6" fill={color} />
      <path d="M4.8 4.8l4.4 4.4M9.2 4.8l-4.4 4.4" stroke="var(--color-card)" stroke-width="1.4" />
    {:else if status.category === "completed"}
      <circle cx="7" cy="7" r="6" fill={color} />
      <path
        d="M4.3 7.2l1.8 1.8 3.6-3.8"
        fill="none"
        stroke="var(--color-card)"
        stroke-width="1.5"
      />
    {:else}
      <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} stroke-width="1.5" />
      {#if status.category === "started"}
        <path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill={color} />
      {:else if status.category === "review"}
        <path d="M7 3.5a3.5 3.5 0 1 1-3.5 3.5H7z" fill={color} />
      {/if}
    {/if}
  </svg>
  {#if label}<span>{status.name}</span>{:else}<span class="sr-only">{status.name}</span>{/if}
</span>
