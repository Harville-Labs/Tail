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

let nav = $state<HTMLElement>();
let before = $state(false);
let after = $state(false);

function measure() {
  if (!nav) return;
  before = nav.scrollLeft > 1;
  after = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1;
}

$effect(() => {
  if (!nav) return;
  const observer = new ResizeObserver(measure);
  observer.observe(nav);
  return () => observer.disconnect();
});

$effect(() => {
  const active = tabs.find((tab) => tab.active)?.href;
  if (!nav || !active) return;
  const link = [...nav.querySelectorAll("a")].find((a) => a.getAttribute("href") === active);
  if (link) nav.scrollLeft = link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2;
  measure();
});

const fade = $derived(
  `--fade-start:${before ? "2rem" : "0rem"};--fade-end:${after ? "2rem" : "0rem"}`,
);
const FADE =
  "[mask-image:linear-gradient(to_right,transparent,#000_var(--fade-start),#000_calc(100%-var(--fade-end)),transparent)]";
</script>

{#if vertical}
  <nav
    bind:this={nav}
    onscroll={measure}
    style={fade}
    aria-label={label}
    class="flex gap-1 overflow-x-auto overflow-y-hidden md:flex-col md:[mask-image:none] {FADE}"
  >
    {#each tabs as tab (tab.href)}
      <a
        href={tab.href}
        aria-current={tab.active ? "page" : undefined}
        class="shrink-0 rounded-md px-3 py-1.5 transition-colors duration-[var(--motion-duration-hover)] {tab.active
          ? 'bg-accent-tint text-primary'
          : 'text-foreground-muted hover:bg-secondary/60 hover:text-foreground'}"
      >
        {tab.label}
      </a>
    {/each}
  </nav>
{:else}
  <nav
    bind:this={nav}
    onscroll={measure}
    style={fade}
    aria-label={label}
    class="-mx-1 flex gap-1 overflow-x-auto overflow-y-hidden {FADE} shadow-[inset_0_calc(-1*var(--border-size))_0_var(--color-border)]"
  >
    {#each tabs as tab (tab.href)}
      <a
        href={tab.href}
        aria-current={tab.active ? "page" : undefined}
        class="relative shrink-0 rounded-t-md px-3 py-2 transition-colors duration-[var(--motion-duration-hover)] hover:text-foreground {tab.active
          ? 'text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary'
          : 'text-foreground-muted'}"
      >
        {tab.label}
      </a>
    {/each}
  </nav>
{/if}
