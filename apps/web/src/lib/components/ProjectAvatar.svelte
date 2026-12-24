<script lang="ts">
let { name }: { name: string } = $props();
</script>

<span
  class="flex size-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-primary text-xs font-medium text-on-primary"
  aria-hidden="true"
>
  {name.trim().slice(0, 1).toUpperCase()}
</span>
