<script lang="ts">
import ChevronDown from "@lucide/svelte/icons/chevron-down";
import type { ComponentProps } from "svelte";
import type { PickOption } from "#lib/option-search.ts";
import LabelChips from "./LabelChips.svelte";
import OptionPopover from "./OptionPopover.svelte";

let {
  label,
  options,
  chosen = $bindable([]),
  none = "None",
  max = 3,
  variant = "outline",
  class: className = "",
  empty,
  disabled = false,
  onopenchange,
}: {
  /** What the field holds, like "Labels"; names the trigger and the list. */
  label: string;
  options: readonly PickOption[];
  chosen?: string[];
  /** What the trigger says while nothing is chosen. */
  none?: string;
  /** How many chips the trigger shows before it counts the rest as "+N". */
  max?: number;
  variant?: ComponentProps<typeof OptionPopover>["variant"];
  class?: string;
  empty?: string;
  disabled?: boolean;
  onopenchange?: (open: boolean) => void;
} = $props();

const picked = $derived(options.filter((o) => chosen.includes(o.value)));

function toggle(value: string) {
  chosen = chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value];
}
</script>

<OptionPopover
  {label}
  triggerLabel={picked.length
    ? `${label}: ${picked.map((o) => o.label).join(", ")}. Edit`
    : `${label}: ${none}. Edit`}
  {options}
  selected={chosen}
  multiple
  {variant}
  size="md"
  {disabled}
  {empty}
  class="h-auto min-h-[calc(var(--size-control-md)-var(--size-hairline))] w-full justify-between py-1 whitespace-normal {className}"
  onpick={toggle}
  {onopenchange}
>
  {#snippet trigger()}
    <span class="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-left">
      {#if picked.length}
        <LabelChips labels={picked.map((o) => ({ name: o.label, color: o.color }))} {max} />
      {:else}
        <span class="text-foreground-muted">{none}</span>
      {/if}
    </span>
    <ChevronDown aria-hidden="true" class="shrink-0 text-foreground-muted" />
  {/snippet}
</OptionPopover>
