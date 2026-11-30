<script lang="ts">
import IssueForm from './IssueForm.svelte';
import LabelChip from './LabelChip.svelte';
import MultiSelectField from './MultiSelectField.svelte';

type Label = { id: string; name: string; color: string };

let {
  labels,
  selected,
  version,
  disabled = false,
}: { labels: Label[]; selected: Label[]; version: number; disabled?: boolean } = $props();

let form: HTMLFormElement | undefined = $state();
let chosen = $state<string[]>([]);
$effect.pre(() => {
  chosen = selected.map((l) => l.id);
});
const options = $derived(labels.map((l) => ({ value: l.id, label: l.name, color: l.color })));
let initial = '';

const idsOf = (ids: readonly string[]) => [...ids].sort().join(',');

function toggle(open: boolean) {
  if (open) {
    initial = idsOf(chosen);
  } else if (idsOf(chosen) !== initial) {
    queueMicrotask(() => form?.requestSubmit());
  }
}
</script>

{#snippet chips()}
  {#if selected.length}
    <span class="flex min-w-0 flex-wrap items-center gap-1">
      {#each selected as label (label.id)}<LabelChip name={label.name} color={label.color} />{/each}
    </span>
  {:else}
    <span class="text-foreground-muted">None</span>
  {/if}
{/snippet}

<div class="grid grid-cols-[6rem_1fr] items-center gap-2">
  <span class="text-foreground-muted">Labels</span>
  {#if disabled}
    <span class="px-3">{@render chips()}</span>
  {:else}
    <IssueForm {version} bind:form class="min-w-0">
      <input type="hidden" name="labels" value="1" />
      {#each chosen as id (id)}<input type="hidden" name="labelIds" value={id} />{/each}
      <MultiSelectField
        label="Labels"
        {options}
        bind:chosen
        variant="ghost"
        none="None"
        max={3}
        empty="No labels yet. A maintainer adds them in project settings."
        onopenchange={toggle}
      />
    </IssueForm>
  {/if}
</div>
