<script lang="ts">
import type { Snippet } from 'svelte';
import IssueForm from './IssueForm.svelte';
import OptionSelect from './OptionSelect.svelte';

let {
  label,
  name,
  value,
  options,
  version,
  disabled = false,
  display,
}: {
  label: string;
  name: string;
  value: string;
  options: readonly { value: string; label: string }[];
  version: number;
  disabled?: boolean;
  display?: Snippet;
} = $props();

let form: HTMLFormElement | undefined = $state();
let current = $derived(value);
</script>

<div class="grid grid-cols-[6rem_1fr] items-center gap-2">
  <span class="text-foreground-muted">{label}</span>
  {#if disabled}
    <span class="px-1">{@render display?.()}</span>
  {:else}
    <IssueForm {version} bind:form>
      <input type="hidden" {name} value={current} />
      <OptionSelect
        {label}
        {options}
        {display}
        variant="ghost"
        class="w-full justify-start"
        value={current}
        onchange={(next) => {
          current = next;
          queueMicrotask(() => form?.requestSubmit());
        }}
      />
    </IssueForm>
  {/if}
</div>
