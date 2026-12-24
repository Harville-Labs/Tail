<script lang="ts">
import ChevronDown from "@lucide/svelte/icons/chevron-down";
import { Select } from "@sivir-ui/svelte";
import type { ComponentProps, Snippet } from "svelte";
import { MENU_SCROLL } from "#lib/menu-class.ts";
import { SEARCH_THRESHOLD } from "#lib/option-search.ts";
import OptionPopover from "./OptionPopover.svelte";

let {
  label,
  options,
  value = $bindable(),
  onchange,
  display,
  variant,
  size,
  class: className = "",
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  value: string;
  /** Called with the new value when the person picks a different option. */
  onchange?: (value: string) => void;
  /** Replaces the selected option's label in the trigger, for an icon beside it. */
  display?: Snippet;
  variant?: ComponentProps<typeof Select.Trigger>["variant"];
  size?: ComponentProps<typeof Select.Trigger>["size"];
  class?: string;
} = $props();

const current = $derived(options.find((o) => o.value === value)?.label ?? "");

function pick(next: string) {
  if (next === value) return;
  value = next;
  onchange?.(next);
}
</script>

{#snippet shown()}
  {#if display}{@render display()}{:else}<span class="min-w-0 truncate">{current}</span>{/if}
{/snippet}

{#if options.length > SEARCH_THRESHOLD}
  <OptionPopover
    {label}
    triggerLabel={label}
    {options}
    selected={[value]}
    variant={variant ?? "outline"}
    size={size ?? "md"}
    class="w-full justify-between {className}"
    onpick={pick}
  >
    {#snippet trigger()}
      <span class="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-left">
        {@render shown()}
      </span>
      <ChevronDown aria-hidden="true" class="shrink-0 text-foreground-muted" />
    {/snippet}
  </OptionPopover>
{:else}
  <Select.Root {value} onValueChange={pick}>
    <Select.Trigger aria-label={label} {variant} {size} class={className}>
      {@render shown()}
    </Select.Trigger>
    <Select.Content class={MENU_SCROLL}>
      {#each options as option (option.value)}
        <Select.Item value={option.value} label={option.label}>{option.label}</Select.Item>
      {/each}
    </Select.Content>
  </Select.Root>
{/if}
