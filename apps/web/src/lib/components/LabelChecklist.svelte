<script lang="ts">
import { Checkbox } from '@sivir-ui/svelte';

let {
  legend,
  labels,
  chosen = $bindable([]),
}: {
  legend: string;
  labels: readonly { id: string; name: string }[];
  chosen?: string[];
} = $props();
</script>

{#if labels.length}
  <fieldset class="flex flex-col gap-2">
    <legend class="mb-1 font-medium">{legend}</legend>
    <input type="hidden" name="labels" value="1" />
    {#each labels as label (label.id)}
      <Checkbox
        label={label.name}
        checked={chosen.includes(label.id)}
        onCheckedChange={(on) => {
          chosen = on ? [...chosen, label.id] : chosen.filter((id) => id !== label.id);
        }}
      />
    {/each}
    {#each chosen as id (id)}<input type="hidden" name="labelIds" value={id} />{/each}
  </fieldset>
{/if}
