<script lang="ts">
let {
  label,
  tabs,
  vertical = false,
}: {
  label: string;
  tabs: { href: string; label: string; active: boolean }[];
  vertical?: boolean;
} = $props();
</script>

{#if vertical}
  <nav aria-label={label} class="flex gap-1 overflow-x-auto md:flex-col">
    {#each tabs as tab (tab.href)}
      <a
        href={tab.href}
        aria-current={tab.active ? 'page' : undefined}
        class="shrink-0 rounded-md px-3 py-1.5 transition-colors duration-[var(--motion-duration-hover)] {tab.active
          ? 'bg-secondary text-foreground'
          : 'text-foreground-muted hover:bg-secondary/60 hover:text-foreground'}"
      >
        {tab.label}
      </a>
    {/each}
  </nav>
{:else}
  <nav aria-label={label} class="-mx-1 flex gap-1 overflow-x-auto border-b border-border">
    {#each tabs as tab (tab.href)}
      <a
        href={tab.href}
        aria-current={tab.active ? 'page' : undefined}
        class="relative shrink-0 rounded-t-md px-3 py-2 transition-colors duration-[var(--motion-duration-hover)] hover:text-foreground {tab.active
          ? 'text-foreground after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-foreground'
          : 'text-foreground-muted'}"
      >
        {tab.label}
      </a>
    {/each}
  </nav>
{/if}
