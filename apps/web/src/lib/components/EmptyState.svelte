<script lang="ts">
import type { Snippet } from 'svelte';

let { title, description, action }: { title: string; description: string; action?: Snippet } =
  $props();
</script>

<div class="flex flex-col items-center gap-2 px-6 py-14 text-center">
  <p class="font-medium">{title}</p>
  <p class="max-w-sm text-foreground-muted">{description}</p>
  {#if action}<div class="mt-3">{@render action()}</div>{/if}
</div>
