<script lang="ts">
let { runs }: { runs: readonly { text: string; hit: boolean }[] } = $props();
</script>

{#each runs as run, index (index)}{#if run.hit}<mark
      class="bg-transparent font-semibold text-primary"
    >
      {run.text}
    </mark>{:else}{run.text}{/if}{/each}
