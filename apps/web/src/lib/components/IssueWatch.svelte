<script lang="ts">
import { ToggleGroup } from "@sivir-ui/svelte";
import type { IssueWatchState } from "@tail/server";
import { WATCH_CHOICES, WATCH_STATE_LABELS, watchChoiceOf } from "#lib/alerts.ts";
import { toastFailure } from "#lib/toast-failure.ts";
import { enhance } from "$app/forms";
import { invalidateAll } from "$app/navigation";

let { state: watchState }: { state: IssueWatchState } = $props();

let form: HTMLFormElement | undefined = $state();
const labelId = $props.id();
let chosen = $derived(watchChoiceOf(watchState));

function choose(next: string | string[] | undefined) {
  const choice = WATCH_CHOICES.find((c) => c.value === next);
  if (!choice || choice.value === chosen) return;
  chosen = choice.value;
  queueMicrotask(() => form?.requestSubmit());
}
</script>

<div class="grid grid-cols-[6rem_1fr] items-center gap-x-2 gap-y-1">
  <span class="text-foreground-muted" id="watch-{labelId}">Email</span>
  <form
    method="POST"
    action="?/watch"
    bind:this={form}
    data-watch-state={watchState}
    use:enhance={() =>
      async ({ result, update }) => {
        if (toastFailure(result, "Couldn't change watching")) await invalidateAll();
        else await update({ reset: false });
      }}
  >
    <input type="hidden" name="watch" value={chosen} />
    <div role="group" aria-labelledby="watch-{labelId}">
      <ToggleGroup.Root
        type="single"
        bind:value={() => chosen, choose}
        class="flex w-full gap-0.5 rounded-[var(--radius-lg)] bg-secondary p-0.5"
      >
        {#each WATCH_CHOICES as choice (choice.value)}
          <ToggleGroup.Item
            value={choice.value}
            class="h-7 flex-1 px-2 data-[state=on]:bg-card data-[state=on]:shadow-[var(--elevation-1)]"
          >
            {choice.label}
          </ToggleGroup.Item>
        {/each}
      </ToggleGroup.Root>
    </div>
  </form>
  {#if chosen === "default"}
    <span class="col-start-2 px-1 text-xs text-foreground-muted">
      {WATCH_STATE_LABELS[watchState]} by default
    </span>
  {/if}
</div>
