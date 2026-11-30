<script lang="ts">
import type { Snippet } from 'svelte';
import { toastFailure } from '#lib/toast-failure.ts';
import { enhance } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import OptionSelect from './OptionSelect.svelte';

let {
  action,
  name,
  label,
  value,
  options,
  fields,
}: {
  action: string;
  name: string;
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  fields?: Snippet;
} = $props();

let form: HTMLFormElement | undefined = $state();
let current = $derived(value);
const longest = $derived(Math.max(...options.map((o) => o.label.length)));
</script>

<form
  method="POST"
  {action}
  bind:this={form}
  style:min-width="{longest + 6}ch"
  use:enhance={() =>
    async ({ result, update }) => {
      if (toastFailure(result, "Couldn't save the change")) await invalidateAll();
      else await update({ reset: false });
    }}
>
  {@render fields?.()}
  <input type="hidden" {name} value={current} />
  <OptionSelect
    {label}
    {options}
    size="sm"
    class="w-full"
    value={current}
    onchange={(next) => {
      current = next;
      queueMicrotask(() => form?.requestSubmit());
    }}
  />
</form>
