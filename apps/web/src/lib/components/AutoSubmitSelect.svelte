<script lang="ts">
import { Select } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import { toastFailure } from '#lib/toast-failure.ts';
import { enhance } from '$app/forms';
import { invalidateAll } from '$app/navigation';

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
  <Select.Root
    value={current}
    onValueChange={(next) => {
      if (next === current) return;
      current = next;
      queueMicrotask(() => form?.requestSubmit());
    }}
  >
    <Select.Trigger aria-label={label} size="sm" class="w-full">
      <span class="min-w-0 truncate">{options.find((o) => o.value === current)?.label ?? ''}</span>
    </Select.Trigger>
    <Select.Content>
      {#each options as option (option.value)}
        <Select.Item value={option.value} label={option.label}>{option.label}</Select.Item>
      {/each}
    </Select.Content>
  </Select.Root>
</form>
