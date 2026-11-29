<script lang="ts">
import { Label, Select } from '@sivir-ui/svelte';

let {
  label,
  name,
  options,
  value = $bindable(),
}: {
  label: string;
  name: string;
  options: readonly { value: string; label: string }[];
  value: string;
} = $props();
</script>

<div class="flex flex-col gap-1.5">
  <Label>{label}</Label>
  <Select.Root bind:value>
    <Select.Trigger aria-label={label}>
      <span class="min-w-0 truncate">{options.find((o) => o.value === value)?.label ?? ''}</span>
    </Select.Trigger>
    <Select.Content>
      {#each options as option (option.value)}
        <Select.Item value={option.value} label={option.label}>{option.label}</Select.Item>
      {/each}
    </Select.Content>
  </Select.Root>
  <input type="hidden" {name} {value} />
</div>
