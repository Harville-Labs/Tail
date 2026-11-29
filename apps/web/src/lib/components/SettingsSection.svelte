<script lang="ts">
import type { Snippet } from 'svelte';

let { title, description, children }: { title: string; description?: string; children: Snippet } =
  $props();
</script>

<section class="mb-8 flex flex-col gap-4">
  <header>
    <h2 class="text-header font-semibold">{title}</h2>
    {#if description}<p class="mt-1 max-w-prose text-foreground-muted">{description}</p>{/if}
  </header>
  {@render children()}
</section>
