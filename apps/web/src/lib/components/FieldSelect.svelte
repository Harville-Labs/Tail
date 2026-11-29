<script lang="ts">
import { Select } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import IssueForm from './IssueForm.svelte';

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
      <Select.Root
        value={current}
        onValueChange={(next) => {
          if (next === current) return;
          current = next;
          queueMicrotask(() => form?.requestSubmit());
        }}
      >
        <Select.Trigger aria-label={label} variant="ghost" class="w-full justify-start">
          {#if display}{@render display()}{:else}{options.find((o) => o.value === current)?.label}{/if}
        </Select.Trigger>
        <Select.Content>
          {#each options as option (option.value)}
            <Select.Item value={option.value} label={option.label}>{option.label}</Select.Item>
          {/each}
        </Select.Content>
      </Select.Root>
    </IssueForm>
  {/if}
</div>
