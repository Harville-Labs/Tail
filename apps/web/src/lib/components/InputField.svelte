<script lang="ts">
import X from '@lucide/svelte/icons/x';
import { Button, Input } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import IssueForm from './IssueForm.svelte';

let {
  label,
  name,
  type,
  value,
  version,
  disabled = false,
  display,
  hint,
  min,
  max,
}: {
  label: string;
  name: string;
  type: 'date' | 'number';
  value: string;
  version: number;
  disabled?: boolean;
  display: Snippet;
  hint?: Snippet;
  min?: number;
  max?: number;
} = $props();

let form: HTMLFormElement | undefined = $state();
let current = $derived(value);

function save(next: string) {
  if (next === current) return;
  current = next;
  queueMicrotask(() => form?.requestSubmit());
}
</script>

<div class="grid grid-cols-[6rem_1fr] items-center gap-2">
  <span class="text-foreground-muted">{label}</span>
  {#if disabled}
    <span class="px-1">{@render display()}</span>
  {:else}
    <IssueForm {version} bind:form class="flex items-center gap-1">
      <input type="hidden" {name} value={current} />
      <div class="min-w-0 flex-1">
        <Input
          {type}
          aria-label={label}
          value={current}
          {min}
          {max}
          step={type === 'number' ? 1 : undefined}
          onchange={(e) => save(e.currentTarget.value.trim())}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save(e.currentTarget.value.trim());
            }
          }}
        />
      </div>
      {#if value !== ''}
        <Button type="button" variant="ghost" size="icon" class="size-7 shrink-0" aria-label="Remove the {label.toLowerCase()}" onclick={() => save('')}>
          <X size={14} aria-hidden="true" />
        </Button>
      {/if}
    </IssueForm>
    {#if hint}<span class="col-start-2 px-1 text-xs">{@render hint()}</span>{/if}
  {/if}
</div>
