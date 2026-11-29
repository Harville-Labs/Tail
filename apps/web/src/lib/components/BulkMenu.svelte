<script lang="ts">
import ChevronDown from '@lucide/svelte/icons/chevron-down';
import { DropdownMenu } from '@sivir-ui/svelte';

let {
  label,
  options,
  onpick,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  onpick: (value: string) => void;
} = $props();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger variant="ghost" size="sm" class="gap-1">
    {label}
    <ChevronDown size={14} aria-hidden="true" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Content>
    <DropdownMenu.Label>{label}</DropdownMenu.Label>
    {#each options as option (option.value)}
      <DropdownMenu.Item callback={() => onpick(option.value)}>{option.label}</DropdownMenu.Item>
    {:else}
      <DropdownMenu.Label>None in this project yet</DropdownMenu.Label>
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
