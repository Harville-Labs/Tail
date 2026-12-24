<script lang="ts" module>
import { z } from "zod";

const PickedIssue = z.object({ id: z.string(), key: z.string(), title: z.string() });
type PickedIssue = z.infer<typeof PickedIssue>;
const Candidates = z.object({ issues: z.array(PickedIssue) });
</script>

<script lang="ts">
import ChevronDown from "@lucide/svelte/icons/chevron-down";
import { onMount } from "svelte";
import OptionPopover from "./OptionPopover.svelte";

let {
  url,
  placeholder,
  exclude = [],
  open = $bindable(false),
  triggerClass = "",
  size = "sm",
  onpick,
}: {
  /** The candidates route, answering `{ issues }`. */
  url: string;
  placeholder: string;
  exclude?: readonly string[];
  open?: boolean;
  triggerClass?: string;
  size?: "sm" | "md";
  onpick: (issue: PickedIssue) => void;
} = $props();

let issues = $state<PickedIssue[] | null>(null);
const shown = $derived((issues ?? []).filter((issue) => !exclude.includes(issue.id)));
const options = $derived(shown.map((i) => ({ value: i.id, label: `${i.key} ${i.title}` })));

async function load() {
  const response = await fetch(url);
  issues = response.ok ? Candidates.parse(await response.json()).issues : [];
}

onMount(() => {
  void load();
});

$effect(() => {
  if (open) void load();
});
</script>

<OptionPopover
  bind:open
  label={placeholder}
  triggerLabel={placeholder}
  {options}
  selected={[]}
  {size}
  searchable
  class="justify-between gap-2 text-foreground-muted {triggerClass}"
  empty={issues === null ? "Loading issues…" : "No issues to pick."}
  onpick={(id) => {
    const issue = shown.find((candidate) => candidate.id === id);
    if (issue) onpick(issue);
  }}
>
  {#snippet trigger()}
    <span class="min-w-0 truncate">{placeholder}</span>
    <ChevronDown size={16} class="shrink-0" aria-hidden="true" />
  {/snippet}
</OptionPopover>
