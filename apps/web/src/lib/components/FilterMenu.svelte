<script lang="ts">
import ChevronDown from '@lucide/svelte/icons/chevron-down';
import { DropdownMenu } from '@sivir-ui/svelte';

let {
  label,
  options,
  selected,
  onchange,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  selected: readonly string[];
  onchange: (value: string) => void;
} = $props();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger variant={selected.length ? 'secondary' : 'ghost'} size="sm" class="gap-1">
    {label}
    {#if selected.length}<span class="tabular-nums text-foreground-muted">{selected.length}</span>{/if}
    <ChevronDown size={14} aria-hidden="true" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Content>
    {#each options as option (option.value)}
      <DropdownMenu.CheckboxItem
        checked={selected.includes(option.value)}
        onclick={(e) => e.preventDefault()}
        onCheckedChange={() => onchange(option.value)}
      >
        {option.label}
      </DropdownMenu.CheckboxItem>
    {:else}
      <DropdownMenu.Label>Nothing to filter by yet</DropdownMenu.Label>
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
