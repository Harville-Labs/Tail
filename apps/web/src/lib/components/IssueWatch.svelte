<script lang="ts">
import { Button } from '@sivir-ui/svelte';
import type { IssueWatchState } from '@tail/server';
import { WATCH_STATE_LABELS, watchChoices } from '#lib/alerts.ts';
import { toastFailure } from '#lib/toast-failure.ts';
import { enhance } from '$app/forms';
import { invalidateAll } from '$app/navigation';

let { state }: { state: IssueWatchState } = $props();
</script>

<div class="grid grid-cols-[6rem_1fr] items-baseline gap-x-2 py-1.5">
  <span class="text-foreground-muted">Email</span>
  <span class="px-1" data-watch-state={state}>{WATCH_STATE_LABELS[state]}</span>
  <form
    method="POST"
    action="?/watch"
    class="col-start-2 flex flex-wrap gap-1"
    use:enhance={() =>
      async ({ result, update }) => {
        if (toastFailure(result, "Couldn't change watching")) await invalidateAll();
        else await update({ reset: false });
      }}
  >
    {#each watchChoices(state) as choice (choice.value)}
      <Button type="submit" name="watch" value={choice.value} variant="ghost" size="sm">{choice.label}</Button>
    {/each}
  </form>
</div>
