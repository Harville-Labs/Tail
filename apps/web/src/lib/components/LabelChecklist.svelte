<script lang="ts">
import { Label } from '@sivir-ui/svelte';
import MultiSelectField from './MultiSelectField.svelte';

let {
  legend,
  labels,
  chosen = $bindable([]),
}: {
  legend: string;
  labels: readonly { id: string; name: string; color?: string }[];
  chosen?: string[];
} = $props();

const options = $derived(labels.map((l) => ({ value: l.id, label: l.name, color: l.color })));
</script>

{#if labels.length}
  <div class="flex min-w-0 flex-col gap-1.5">
    <Label>{legend}</Label>
    <input type="hidden" name="labels" value="1" />
    <MultiSelectField label={legend} {options} bind:chosen none="No labels" />
    {#each chosen as id (id)}<input type="hidden" name="labelIds" value={id} />{/each}
  </div>
{/if}
