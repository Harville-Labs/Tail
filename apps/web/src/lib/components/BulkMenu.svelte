<script lang="ts">
import ChevronDown from '@lucide/svelte/icons/chevron-down';
import OptionPopover from './OptionPopover.svelte';

let {
  label,
  options,
  onpick,
  menuLabel = label,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  onpick: (value: string) => void;
  menuLabel?: string;
} = $props();
</script>

<OptionPopover
  label={menuLabel}
  {options}
  selected={[]}
  class="gap-1"
  empty="None in this project yet."
  {onpick}
>
  {#snippet trigger()}
    {label}
    <ChevronDown size={14} aria-hidden="true" />
  {/snippet}
</OptionPopover>
