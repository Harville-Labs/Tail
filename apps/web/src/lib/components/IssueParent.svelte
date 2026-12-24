<script lang="ts">
import type { RelatedIssue } from "@tail/server";
import { issueHref } from "#lib/issues.ts";
import { postAction } from "#lib/post-action.ts";
import FieldClear from "./FieldClear.svelte";
import IssuePicker from "./IssuePicker.svelte";
import StatusIcon from "./StatusIcon.svelte";

let {
  parent,
  exclude,
  candidates,
  editable,
  open = $bindable(false),
}: {
  parent: RelatedIssue | null;
  /** The issue and its sub-issues, which can't be its parent. */
  exclude: readonly string[];
  candidates: string;
  editable: boolean;
  open?: boolean;
} = $props();

const setParent = (parentId: string) =>
  postAction("?/setParent", { parentId }, "Couldn't change the parent");
</script>

<div class="grid grid-cols-[6rem_1fr] items-center gap-2" data-issue-parent>
  <span class="text-foreground-muted">Parent</span>
  {#if editable && (!parent || open)}
    <div class="min-w-0">
      <IssuePicker
        url={candidates}
        placeholder={parent ? "Change the parent" : "None"}
        {exclude}
        bind:open
        triggerClass="w-full min-w-0"
        size="md"
        onpick={(issue) => setParent(issue.id)}
      />
    </div>
  {:else if parent}
    <div class="relative min-w-0">
      <a
        href={issueHref(parent.key)}
        class="flex h-[calc(var(--size-control-md)-var(--size-hairline))] min-w-0 items-center gap-1.5 rounded-[var(--radius-lg)] pl-3 transition-colors duration-[var(--motion-duration-hover)] hover:bg-foreground/[0.08] {editable
          ? 'pr-9'
          : 'pr-3'}"
        title="{parent.key} {parent.title}"
      >
        <StatusIcon status={parent.status} />
        <span class="shrink-0 text-foreground-muted tabular-nums">{parent.key}</span>
        <span class="truncate">{parent.title}</span>
      </a>
      {#if editable}<FieldClear label="Remove the parent" onclear={() => setParent("")} />{/if}
    </div>
  {:else}
    <span class="px-3 text-foreground-muted">None</span>
  {/if}
</div>
