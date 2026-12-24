<script lang="ts">
let {
  name,
  color,
  class: className = "max-w-40",
}: { name: string; color?: string; class?: string } = $props();
</script>

<span
  class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs text-foreground shadow-[inset_0_0_0_var(--border-size)_var(--color-border)] {className}"
  title={name}
>
  {#if color}<span
      class="size-2 shrink-0 rounded-full"
      style:background-color={color}
      aria-hidden="true"
    ></span>{/if}
  <span class="truncate">{name}</span>
</span>
