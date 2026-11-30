<script lang="ts">
import { describeCopy, type PlannedCopy } from '#lib/delete-plan.ts';

let {
  plan,
  withKeys = false,
}: {
  /** Null while the plan loads. */
  plan: { copies: readonly PlannedCopy[]; total: number } | null;
  /** Names each copy's Tail issue, for a dialog covering several. */
  withKeys?: boolean;
} = $props();

const more = $derived(plan ? plan.total - plan.copies.length : 0);
</script>

{#if plan === null}
  <p class="text-foreground-muted">Checking for synced copies on GitHub and GitLab…</p>
{:else if plan.total > 0}
  <div class="flex flex-col gap-1.5">
    <p class="font-medium">Synced copies</p>
    <ul class="flex max-h-64 list-disc flex-col gap-1 overflow-y-auto pl-5 text-foreground-muted">
      {#each plan.copies as copy (`${copy.issueKey} ${copy.repo}`)}
        <li>{describeCopy(copy, withKeys)}</li>
      {/each}
      {#if more > 0}
        <li>And {more} more {more === 1 ? 'copy' : 'copies'}, handled the same way.</li>
      {/if}
    </ul>
  </div>
{/if}
