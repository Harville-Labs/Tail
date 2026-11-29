<script lang="ts">
import { toast } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import { enhance } from '$app/forms';
import { invalidateAll } from '$app/navigation';

let {
  version,
  form = $bindable(),
  class: className = '',
  onsaved,
  children,
}: {
  version: number;
  form?: HTMLFormElement;
  class?: string;
  onsaved?: () => void;
  children: Snippet;
} = $props();
</script>

<form
  method="POST"
  action="?/update"
  class={className}
  bind:this={form}
  use:enhance={() =>
    async ({ result, update }) => {
      if (result.type === 'failure') {
        const message = String(result.data?.message ?? 'The change was not saved.');
        toast.error("Couldn't save the change", {
          description: message,
          ...(result.status === 409 && {
            actions: [{ label: 'Reload', callback: () => void invalidateAll() }],
          }),
        });
        await update({ reset: false });
        return;
      }
      await update({ reset: false });
      if (result.type === 'success') onsaved?.();
    }}
>
  <input type="hidden" name="version" value={version} />
  {@render children()}
</form>
