<script lang="ts">
let {
  label,
  options,
}: {
  label: string;
  options: { label: string; href: string; active: boolean; disabled?: boolean }[];
} = $props();
</script>

<div
  role="group"
  aria-label={label}
  class="inline-flex rounded-[var(--radius-lg)] bg-secondary p-0.5"
>
  {#each options as option (option.label)}
    {#if option.disabled}
      <span
        aria-disabled="true"
        class="rounded-md px-2.5 py-1 text-sm text-foreground-muted opacity-[var(--opacity-disabled)]"
      >
        {option.label}
      </span>
    {:else}
      <a
        href={option.href}
        aria-current={option.active ? "true" : undefined}
        data-sveltekit-noscroll
        data-sveltekit-replacestate
        class="rounded-md px-2.5 py-1 text-sm transition-colors duration-[var(--motion-duration-hover)] {option.active
          ? 'bg-card text-foreground shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]'
          : 'text-foreground-muted hover:text-foreground'}"
      >
        {option.label}
      </a>
    {/if}
  {/each}
</div>
