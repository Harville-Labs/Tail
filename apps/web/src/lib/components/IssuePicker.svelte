<script lang="ts">
import { Combobox } from '@sivir-ui/svelte';
import { onMount } from 'svelte';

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
let value = $state('');
const shown = $derived((issues ?? []).filter((issue) => !exclude.includes(issue.id)));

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

<Combobox.Root
  bind:open
  bind:value
  onValueChange={(id) => {
    const issue = shown.find((candidate) => candidate.id === id);
    value = '';
    if (issue) onpick(issue);
  }}
>
  <Combobox.Trigger {placeholder} aria-label={placeholder} searchPlacement="menu" variant="ghost" {size} class="text-foreground-muted {triggerClass}" />
  <Combobox.Content class="w-96 max-w-[calc(100vw-2rem)]">
    <Combobox.Results>
      {#if issues === null}
        <Combobox.Label>Loading issues…</Combobox.Label>
      {:else if shown.length === 0}
        <Combobox.Label>No issues to pick.</Combobox.Label>
      {/if}
      {#each shown as issue (issue.id)}
        <Combobox.Item value={issue.id} label="{issue.key} {issue.title}" class="whitespace-nowrap" />
      {/each}
    </Combobox.Results>
  </Combobox.Content>
</Combobox.Root>
