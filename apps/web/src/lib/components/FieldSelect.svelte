<script lang="ts">
import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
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
  link = null,
}: {
  label: string;
  name: string;
  value: string;
  options: readonly { value: string; label: string }[];
  version: number;
  disabled?: boolean;
  display?: Snippet;
  /** Where the chosen value lives, shown as a link beside the field; its name says what it opens. */
  link?: { href: string; label: string } | null;
} = $props();

let form: HTMLFormElement | undefined = $state();
let current = $derived(value);
</script>

<div class="grid grid-cols-[6rem_1fr] items-center gap-2">
  <span class="text-foreground-muted">{label}</span>
  <div class="flex min-w-0 items-center gap-1">
    <div class="min-w-0 flex-1">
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
    {#if link}
      <a
        href={link.href}
        aria-label={link.label}
        title={link.label}
        class="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-foreground-muted transition-colors [transition-duration:var(--motion-duration-hover)] hover:bg-foreground/[0.08] hover:text-foreground"
      >
        <ArrowUpRight size={16} aria-hidden="true" />
      </a>
    {/if}
  </div>
</div>
