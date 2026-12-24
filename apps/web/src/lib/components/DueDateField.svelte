<script lang="ts">
import Calendar from "@lucide/svelte/icons/calendar";
import { Button } from "@sivir-ui/svelte";
import { formatDueDate } from "@tail/domain";
import DueDate from "./DueDate.svelte";
import FieldClear from "./FieldClear.svelte";
import IssueForm from "./IssueForm.svelte";

let {
  value,
  closed,
  version,
  disabled = false,
}: { value: string | null; closed: boolean; version: number; disabled?: boolean } = $props();

let form: HTMLFormElement | undefined = $state();
let picker: HTMLInputElement | undefined = $state();
let current = $derived(value ?? "");

function save(next: string) {
  if (next === current) return;
  current = next;
  queueMicrotask(() => form?.requestSubmit());
}

function openPicker() {
  try {
    picker?.showPicker();
  } catch {
    picker?.focus();
  }
}
</script>

{#snippet shown()}
  {#if current}
    <DueDate dueDate={current} {closed} />
  {:else}
    <span class="text-foreground-muted">None</span>
  {/if}
{/snippet}

<div class="grid grid-cols-[6rem_1fr] items-center gap-2">
  <span class="text-foreground-muted">Due date</span>
  {#if disabled}
    <span class="px-3">{@render shown()}</span>
  {:else}
    <IssueForm {version} bind:form class="relative min-w-0">
      <input type="hidden" name="dueDate" value={current} />
      <input
        bind:this={picker}
        type="date"
        tabindex="-1"
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 opacity-0"
        value={current}
        onchange={(e) => save(e.currentTarget.value)}
      />
      <Button
        type="button"
        variant="ghost"
        class="relative w-full justify-start pr-9"
        aria-label={current ? `Due date ${formatDueDate(current)}, change` : "Set a due date"}
        onclick={openPicker}
      >
        {@render shown()}
        {#if !current}
          <Calendar
            class="absolute right-[var(--padding-button-x,calc(var(--spacing)*3+var(--size-hairline)))] size-4 text-foreground-muted"
            aria-hidden="true"
          />
        {/if}
      </Button>
      {#if current}<FieldClear label="Remove the due date" onclear={() => save("")} />{/if}
    </IssueForm>
  {/if}
</div>
