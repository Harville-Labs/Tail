<script lang="ts">
import { formatPoints } from "@tail/domain";
import FieldClear from "./FieldClear.svelte";
import IssueForm from "./IssueForm.svelte";

let {
  value,
  version,
  disabled = false,
}: { value: number | null; version: number; disabled?: boolean } = $props();

let form: HTMLFormElement | undefined = $state();
let current = $derived(value === null ? "" : String(value));
let draft = $derived(current);

function save(next: string) {
  draft = next;
  if (next === current) return;
  current = next;
  queueMicrotask(() => form?.requestSubmit());
}
</script>

<div class="grid grid-cols-[6rem_1fr] items-center gap-2">
  <span class="text-foreground-muted">Estimate</span>
  {#if disabled}
    <span class="px-3 {value === null ? 'text-foreground-muted' : 'tabular-nums'}">
      {value === null ? "None" : formatPoints(value)}
    </span>
  {:else}
    <IssueForm {version} bind:form class="relative min-w-0">
      <input type="hidden" name="estimate" value={current} />
      <label
        class="flex h-[calc(var(--size-control-md)-var(--size-hairline))] w-full cursor-text items-center gap-1 rounded-[var(--radius-lg)] pr-9 pl-[calc(var(--spacing)*3+var(--size-hairline))] transition-[background-color,box-shadow] duration-[var(--motion-duration-hover)] hover:bg-foreground/[0.08] has-[:focus-visible]:bg-[var(--color-field)] has-[:focus-visible]:shadow-[var(--focus-ring)]"
      >
        <input
          type="number"
          inputmode="numeric"
          min={0}
          max={1000}
          step={1}
          placeholder="None"
          aria-label="Estimate in points"
          value={draft}
          oninput={(e) => (draft = e.currentTarget.value)}
          style:width="{draft === '' ? 5 : draft.length + 1}ch"
          class="min-w-0 bg-transparent tabular-nums outline-none [appearance:textfield] placeholder:text-foreground-muted [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          onchange={(e) => save(e.currentTarget.value.trim())}
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              save(e.currentTarget.value.trim());
            }
            if (e.key === "Escape") {
              draft = current;
              e.currentTarget.blur();
            }
          }}
        />
        {#if draft !== ""}<span class="text-foreground-muted">
            {draft === "1" ? "pt" : "pts"}
          </span>{/if}
      </label>
      {#if current !== ""}<FieldClear label="Remove the estimate" onclear={() => save("")} />{/if}
    </IssueForm>
  {/if}
</div>
