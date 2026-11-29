<script lang="ts">
import {
  CATEGORY_LABELS,
  formatPoints,
  STATUS_CATEGORIES,
  type StatusCategory,
  type Tally,
} from '@tail/domain';

let { byCategory }: { byCategory: Partial<Record<StatusCategory, Tally>> } = $props();

const rows = $derived(
  STATUS_CATEGORIES.flatMap((category) => {
    const tally = byCategory[category];
    return tally ? [{ category, tally }] : [];
  }),
);
</script>

{#if rows.length}
  <ul class="flex flex-wrap gap-x-5 gap-y-1 text-foreground-muted tabular-nums" aria-label="Issues by status category">
    {#each rows as row (row.category)}
      <li data-category={row.category}>
        <span class="text-foreground">{CATEGORY_LABELS[row.category]}</span>
        {row.tally.points === null
          ? row.tally.issues
          : `${row.tally.issues} · ${formatPoints(row.tally.points)}`}
      </li>
    {/each}
  </ul>
{/if}
