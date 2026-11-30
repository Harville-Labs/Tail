<script lang="ts">
import ChevronDown from '@lucide/svelte/icons/chevron-down';
import { onMount } from 'svelte';
import OptionPopover from './OptionPopover.svelte';

export type PickedIssue = { id: string; key: string; title: string };

let {
  url,
  placeholder,
  exclude = [],
  open = $bindable(false),
  triggerClass = '',
  size = 'sm',
  onpick,
}: {
  /** The candidates route, answering `{ issues }`. */
  url: string;
  placeholder: string;
  exclude?: readonly string[];
  open?: boolean;
  triggerClass?: string;
  size?: 'sm' | 'md';
  onpick: (issue: PickedIssue) => void;
} = $props();

let issues = $state<PickedIssue[] | null>(null);
const shown = $derived((issues ?? []).filter((issue) => !exclude.includes(issue.id)));
const options = $derived(shown.map((i) => ({ value: i.id, label: `${i.key} ${i.title}` })));

async function load() {
  const response = await fetch(url);
  issues = response.ok ? ((await response.json()) as { issues: PickedIssue[] }).issues : [];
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
  empty={issues === null ? 'Loading issues…' : 'No issues to pick.'}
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
