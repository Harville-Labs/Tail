<script lang="ts">
import { DropdownMenu } from '@sivir-ui/svelte';
import IssueForm from './IssueForm.svelte';
import LabelChip from './LabelChip.svelte';

type Label = { id: string; name: string; color: string };

let {
  labels,
  selected,
  version,
  disabled = false,
}: { labels: Label[]; selected: Label[]; version: number; disabled?: boolean } = $props();

let form: HTMLFormElement | undefined = $state();
let chosen = $state<string[]>([]);
let initial = '';

const idsOf = (ids: readonly string[]) => [...ids].sort().join(',');

function toggle(open: boolean) {
  if (open) {
    chosen = selected.map((l) => l.id);
    initial = idsOf(chosen);
  } else if (idsOf(chosen) !== initial) {
    queueMicrotask(() => form?.requestSubmit());
  }
}
</script>

<div class="grid grid-cols-[6rem_1fr] items-start gap-2">
  <span class="pt-1.5 text-foreground-muted">Labels</span>
  <div class="flex flex-wrap items-center gap-1">
    {#each selected as label (label.id)}<LabelChip name={label.name} color={label.color} />{/each}
    {#if !disabled}
      <IssueForm {version} bind:form>
        <input type="hidden" name="labels" value="1" />
        {#each chosen as id (id)}<input type="hidden" name="labelIds" value={id} />{/each}
        <DropdownMenu.Root onOpenChange={toggle}>
          <DropdownMenu.Trigger variant="ghost" size="sm" class="text-foreground-muted">
            {selected.length ? 'Edit' : 'Add labels'}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content>
            {#each labels as label (label.id)}
              <DropdownMenu.CheckboxItem
                checked={chosen.includes(label.id)}
                onclick={(e) => e.preventDefault()}
                onCheckedChange={(on) => {
                  chosen = on ? [...chosen, label.id] : chosen.filter((id) => id !== label.id);
                }}
              >
                <span class="size-2 rounded-full" style:background-color={label.color} aria-hidden="true"></span>
                {label.name}
              </DropdownMenu.CheckboxItem>
            {:else}
              <DropdownMenu.Label>No labels yet. A maintainer adds them in project settings.</DropdownMenu.Label>
            {/each}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </IssueForm>
    {:else if selected.length === 0}
      <span class="pt-1.5 text-foreground-muted">None</span>
    {/if}
  </div>
</div>
