<script lang="ts">
import { Switch } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import { toastFailure } from '#lib/toast-failure.ts';
import { enhance } from '$app/forms';
import { invalidateAll } from '$app/navigation';

let {
  action,
  name,
  label,
  checked,
  showLabel = false,
  fields,
}: {
  action: string;
  name: string;
  label: string;
  checked: boolean;
  showLabel?: boolean;
  fields?: Snippet;
} = $props();

let form: HTMLFormElement | undefined = $state();
let current = $derived(checked);
</script>

<form
  method="POST"
  {action}
  bind:this={form}
  use:enhance={() =>
    async ({ result, update }) => {
      if (toastFailure(result, "Couldn't save the change")) await invalidateAll();
      else await update({ reset: false });
    }}
>
  {@render fields?.()}
  <input type="hidden" {name} value={current ? 'on' : ''} />
  <Switch
    checked={current}
    label={showLabel ? label : undefined}
    aria-label={showLabel ? undefined : label}
    onclick={() => {
      current = !current;
      queueMicrotask(() => form?.requestSubmit());
    }}
  />
</form>
