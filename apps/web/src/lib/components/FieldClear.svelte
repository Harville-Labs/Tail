<script lang="ts">
import X from '@lucide/svelte/icons/x';
import { Button } from '@sivir-ui/svelte';

let { label, onclear }: { label: string; onclear: () => void } = $props();
</script>

<Button
  type="button"
  variant="ghost"
  size="icon"
  class="absolute top-1/2 right-1.5 size-7 -translate-y-1/2 text-foreground-muted hover:text-foreground"
  aria-label={label}
  onclick={onclear}
>
  <X size={14} aria-hidden="true" />
</Button>
