<script lang="ts">
import X from "@lucide/svelte/icons/x";
import { Button, Input, Progress } from "@sivir-ui/svelte";
import { formatPoints, type Progress as ProgressCounts } from "@tail/domain";
import type { RelatedIssue } from "@tail/server";
import { postAction } from "#lib/post-action.ts";
import IssuePicker from "./IssuePicker.svelte";
import RelatedIssueLink from "./RelatedIssueLink.svelte";

let {
  subIssues,
  progress,
  exclude,
  candidates,
  editable,
}: {
  subIssues: RelatedIssue[];
  progress: ProgressCounts;
  /** The issue, its parent, and its sub-issues, which the picker leaves out. */
  exclude: readonly string[];
  candidates: string;
  editable: boolean;
} = $props();

const summary = $derived(
  progress.points
    ? `${progress.closed} of ${progress.total} closed · ${progress.points.closed} of ${formatPoints(progress.points.total)}`
    : `${progress.closed} of ${progress.total} closed`,
);

let title = $state("");
let creating = $state(false);

async function create() {
  const text = title.trim();
  if (!text) return;
  creating = true;
  if (await postAction("?/createSubIssue", { title: text }, "Couldn't create the sub-issue")) {
    title = "";
  }
  creating = false;
}
</script>

{#if subIssues.length || editable}
  <section
    aria-labelledby="sub-issues"
    class="flex flex-col gap-3 border-t border-border pt-6"
    data-sub-issues
  >
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h2 id="sub-issues" class="font-medium">Sub-issues</h2>
      {#if progress.total > 0}
        <div class="flex min-w-40 flex-1 items-center gap-3" data-progress>
          <Progress value={progress.closed} max={progress.total} class="max-w-48" />
          <span class="text-foreground-muted tabular-nums">{summary}</span>
        </div>
      {/if}
    </div>
    {#if subIssues.length}
      <ul class="flex flex-col">
        {#each subIssues as child (child.id)}
          <li class="flex items-center gap-1">
            <RelatedIssueLink issue={child} />
            {#if editable}
              <Button
                variant="ghost"
                size="icon"
                class="size-7 shrink-0"
                aria-label="Remove {child.key} from the sub-issues"
                onclick={() =>
                  postAction(
                    "?/removeSubIssue",
                    { childId: child.id },
                    "Couldn't remove the sub-issue",
                  )}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if editable}
      <div class="flex flex-wrap items-center gap-2">
        <form
          class="flex min-w-0 flex-1 basis-64 items-center gap-2"
          onsubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <div class="min-w-0 flex-1">
            <Input
              aria-label="New sub-issue title"
              placeholder="New sub-issue title"
              bind:value={title}
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            loading={creating}
            disabled={!title.trim()}
          >
            Create
          </Button>
        </form>
        <IssuePicker
          url={candidates}
          placeholder="Add existing issue"
          {exclude}
          onpick={(issue) =>
            postAction("?/addSubIssue", { childId: issue.id }, "Couldn't add the sub-issue")}
        />
      </div>
    {/if}
  </section>
{/if}
