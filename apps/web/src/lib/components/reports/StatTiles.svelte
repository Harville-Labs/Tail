<script lang="ts">
let { tiles }: { tiles: { label: string; value: string }[] } = $props();
</script>

<dl class="grid grid-cols-2 gap-3 sm:grid-cols-3">
  {#each tiles as tile (tile.label)}
    <div
      class="flex flex-col gap-1 rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
    >
      <dt class="text-sm text-foreground-muted">{tile.label}</dt>
      <dd class="text-xl font-semibold">{tile.value}</dd>
    </div>
  {/each}
</dl>
