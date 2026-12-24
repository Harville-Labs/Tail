<script lang="ts">
import { Popover } from "@sivir-ui/svelte";
import type { ComponentProps, Snippet } from "svelte";
import type { PickOption } from "#lib/option-search.ts";
import SearchList from "./SearchList.svelte";

let {
  options,
  selected,
  multiple = false,
  label,
  triggerLabel,
  onpick,
  onopenchange,
  trigger,
  searchable,
  empty,
  variant = "ghost",
  size = "sm",
  class: triggerClass = "",
  placement = "bottom-start",
  disabled = false,
  open = $bindable(false),
}: {
  options: readonly PickOption[];
  selected: readonly string[];
  multiple?: boolean;
  /** Names the list for assistive technology. */
  label: string;
  /** Replaces the trigger's visible text as its name, where the text alone says too little. */
  triggerLabel?: string;
  onpick: (value: string) => void;
  onopenchange?: (open: boolean) => void;
  trigger: Snippet;
  searchable?: boolean;
  empty?: string;
  variant?: ComponentProps<typeof Popover.Trigger>["variant"];
  size?: ComponentProps<typeof Popover.Trigger>["size"];
  class?: string;
  placement?: ComponentProps<typeof Popover.Root>["placement"];
  disabled?: boolean;
  open?: boolean;
} = $props();
</script>

<Popover.Root bind:open {placement} onOpenChange={onopenchange}>
  <Popover.Trigger
    {variant}
    {size}
    {disabled}
    aria-label={triggerLabel}
    aria-haspopup="listbox"
    class={triggerClass}
  >
    {@render trigger()}
  </Popover.Trigger>
  <Popover.Content
    role="none"
    focusTrap={false}
    class="sivir-menu-panel w-72 min-w-[var(--popover-trigger-width)] max-w-[min(32rem,calc(100vw-1rem))]"
    surfaceClass="flex min-h-0 flex-col overflow-hidden p-0"
  >
    <SearchList
      {options}
      {selected}
      {multiple}
      {label}
      {searchable}
      {empty}
      onpick={(value) => {
        onpick(value);
        if (!multiple) open = false;
      }}
    />
  </Popover.Content>
</Popover.Root>
