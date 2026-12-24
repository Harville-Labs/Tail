<script lang="ts">
import ChevronDown from "@lucide/svelte/icons/chevron-down";
import OptionPopover from "./OptionPopover.svelte";

let {
  label,
  options,
  selected,
  onchange,
  named = false,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  selected: readonly string[];
  onchange: (value: string) => void;
  /** Show the chosen option's name instead of a count, where a number would read as a value. */
  named?: boolean;
} = $props();
const chosen = $derived(
  named && selected.length === 1 ? options.find((o) => o.value === selected[0])?.label : undefined,
);
</script>

<OptionPopover
  {label}
  {options}
  {selected}
  multiple
  variant={selected.length ? "secondary" : "ghost"}
  class="gap-1"
  empty="Nothing to filter by yet."
  onpick={onchange}
>
  {#snippet trigger()}
    {label}
    {#if chosen}<span class="max-w-32 truncate text-foreground-muted">
        {chosen}
      </span>{:else if selected.length}<span class="tabular-nums text-foreground-muted">
        {selected.length}
      </span>{/if}
    <ChevronDown size={14} aria-hidden="true" />
  {/snippet}
</OptionPopover>
