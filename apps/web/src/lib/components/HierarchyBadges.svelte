<script lang="ts">
import Ban from "@lucide/svelte/icons/ban";
import CornerDownRight from "@lucide/svelte/icons/corner-down-right";
import ListTree from "@lucide/svelte/icons/list-tree";

let {
  issue,
}: {
  issue: {
    parent: { key: string; title: string } | null;
    subIssues: { closed: number; total: number };
    blocked: boolean;
  };
} = $props();
</script>

{#if issue.blocked}
  <span
    class="inline-flex shrink-0 items-center gap-1 text-error"
    title="An open issue blocks this one"
    data-blocked
  >
    <Ban size={12} aria-hidden="true" />Blocked
  </span>
{/if}
{#if issue.subIssues.total > 0}
  <span
    class="inline-flex shrink-0 items-center gap-1 tabular-nums"
    title="{issue.subIssues.closed} of {issue.subIssues.total} sub-issues closed"
  >
    <ListTree size={12} aria-hidden="true" />{issue.subIssues.closed}/{issue.subIssues.total}
  </span>
{/if}
{#if issue.parent}
  <span
    class="inline-flex min-w-0 items-center gap-1"
    title="Sub-issue of {issue.parent.key} {issue.parent.title}"
  >
    <CornerDownRight size={12} aria-hidden="true" class="shrink-0" /><span class="truncate">
      {issue.parent.key}
    </span>
  </span>
{/if}
