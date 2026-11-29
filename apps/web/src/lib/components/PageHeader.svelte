<script lang="ts">
import type { Snippet } from 'svelte';

let { title, subtitle, actions }: { title: string; subtitle?: string; actions?: Snippet } =
  $props();
</script>

<div class="mb-6 flex flex-wrap items-end gap-4">
  <div class="min-w-0 flex-1">
    <h1 class="text-2xl font-semibold tracking-tight">{title}</h1>
    {#if subtitle}<p class="text-foreground-muted">{subtitle}</p>{/if}
  </div>
  {@render actions?.()}
</div>
