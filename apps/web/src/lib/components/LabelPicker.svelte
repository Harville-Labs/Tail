<script lang="ts">
import ChevronDown from '@lucide/svelte/icons/chevron-down';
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
      <DropdownMenu.Root onOpenChange={toggle}>
        <DropdownMenu.Trigger
          variant="ghost"
          aria-label={selected.length ? `Labels: ${selected.map((l) => l.name).join(', ')}. Edit` : 'Add labels'}
          class="relative h-auto min-h-[calc(var(--size-control-md)-var(--size-hairline))] w-full justify-start py-1 pr-9"
        >
          {@render chips()}
          <ChevronDown class="absolute right-[var(--padding-button-x,calc(var(--spacing)*3+var(--size-hairline)))] size-4 text-foreground-muted" aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content>
            {#each labels as label (label.id)}
              <DropdownMenu.CheckboxItem
                class="justify-start"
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
  {/if}
</div>
