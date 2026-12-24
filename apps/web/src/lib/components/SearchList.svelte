<script lang="ts">
import Check from "@lucide/svelte/icons/check";
import Search from "@lucide/svelte/icons/search";
import {
  filterOptions,
  matchRuns,
  type PickOption,
  SEARCH_THRESHOLD,
  stepIndex,
} from "#lib/option-search.ts";
import HighlightedText from "./HighlightedText.svelte";

let {
  options,
  selected,
  multiple = false,
  label,
  onpick,
  searchable = options.length > SEARCH_THRESHOLD,
  empty = "Nothing to pick yet.",
}: {
  options: readonly PickOption[];
  selected: readonly string[];
  multiple?: boolean;
  label: string;
  onpick: (value: string) => void;
  searchable?: boolean;
  empty?: string;
} = $props();

const id = $props.id();
const listId = `${id}-list`;
let query = $state("");
let activeValue = $state<string | null>(null);

const shown = $derived(filterOptions(options, query));
const active = $derived(
  shown.find((option) => option.value === activeValue) ??
    shown.find((option) => selected.includes(option.value)) ??
    shown[0] ??
    null,
);
const activeIndex = $derived(active ? shown.indexOf(active) : -1);
const status = $derived(`${shown.length} ${shown.length === 1 ? "option" : "options"}.`);

function focusInput(node: HTMLInputElement) {
  node.focus({ preventScroll: true });
}

function goto(index: number) {
  const next = shown[index];
  if (!next) return;
  activeValue = next.value;
  document.getElementById(`${id}-${index}`)?.scrollIntoView({ block: "nearest" });
}

function keydown(event: KeyboardEvent) {
  if (event.key === "ArrowDown") goto(stepIndex(activeIndex, 1, shown.length));
  else if (event.key === "ArrowUp") goto(stepIndex(activeIndex, -1, shown.length));
  else if (event.key === "Home" && !query) goto(0);
  else if (event.key === "End" && !query) goto(shown.length - 1);
  else if (event.key === "Enter" && active) onpick(active.value);
  else return;
  event.preventDefault();
}
</script>

<div class="flex min-h-0 flex-1 flex-col" data-search-list>
  <div
    class={searchable ? "flex shrink-0 items-center gap-2 border-b border-border px-3" : "sr-only"}
  >
    {#if searchable}<Search
        size={14}
        class="shrink-0 text-foreground-muted"
        aria-hidden="true"
      />{/if}
    <input
      use:focusInput
      bind:value={query}
      type="text"
      role="combobox"
      autocomplete="off"
      spellcheck="false"
      placeholder="Search"
      aria-label="Search {label}"
      aria-autocomplete="list"
      aria-expanded="true"
      aria-controls={listId}
      aria-activedescendant={active ? `${id}-${activeIndex}` : undefined}
      class="h-10 min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-foreground-muted"
      oninput={() => (activeValue = null)}
      onkeydown={keydown}
    />
  </div>
  <div
    id={listId}
    role="listbox"
    aria-label={label}
    aria-multiselectable={multiple || undefined}
    tabindex="-1"
    class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 [max-height:min(18rem,calc(var(--popover-available-height,100vh)-3.5rem))]"
    onmousedown={(event) => event.preventDefault()}
  >
    {#each shown as option, index (option.value)}
      {@const on = selected.includes(option.value)}
      <!-- svelte-ignore a11y_click_events_have_key_events (the input drives the keyboard through aria-activedescendant) -->
      <div
        id="{id}-{index}"
        role="option"
        aria-selected={on}
        tabindex="-1"
        data-active={active?.value === option.value}
        class="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors [transition-duration:var(--motion-duration-hover)] data-[active=true]:bg-foreground/[0.07]"
        onmouseenter={() => (activeValue = option.value)}
        onclick={() => onpick(option.value)}
      >
        {#if multiple}
          <span
            class="flex size-4 shrink-0 items-center justify-center rounded-[var(--radius-sm)] {on
              ? 'bg-primary text-[var(--color-on-primary)]'
              : 'shadow-[inset_0_0_0_var(--border-size)_var(--color-border-strong)]'}"
            aria-hidden="true"
          >
            {#if on}<Check size={12} strokeWidth={3} />{/if}
          </span>
        {/if}
        {#if option.color}
          <span
            class="size-2 shrink-0 rounded-full"
            style:background-color={option.color}
            aria-hidden="true"
          ></span>
        {/if}
        <span class="min-w-0 flex-1 truncate" title={option.label}>
          <HighlightedText runs={matchRuns(option.label, query)} />
        </span>
        {#if !multiple && on}<Check
            size={16}
            class="shrink-0 text-foreground-muted"
            aria-hidden="true"
          />{/if}
      </div>
    {:else}
      <p class="px-2 py-2.5 text-sm text-foreground-muted">
        {options.length === 0 ? empty : "Nothing matches."}
      </p>
    {/each}
  </div>
  <span class="sr-only" role="status" aria-live="polite">{searchable ? status : ""}</span>
</div>
