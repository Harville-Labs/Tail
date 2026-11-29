<script lang="ts">
import X from '@lucide/svelte/icons/x';
import { Button } from '@sivir-ui/svelte';
import type { RelatedIssue } from '@tail/server';
import { issueHref } from '#lib/issues.ts';
import { postAction } from '#lib/post-action.ts';
import IssuePicker from './IssuePicker.svelte';
import StatusIcon from './StatusIcon.svelte';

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
  postAction('?/setParent', { parentId }, "Couldn't change the parent");
</script>

<div class="grid grid-cols-[6rem_1fr] items-center gap-2" data-issue-parent>
  <span class="text-foreground-muted">Parent</span>
  <div class="flex min-w-0 items-center gap-1">
    {#if parent}
      <a href={issueHref(parent.key)} class="flex min-w-0 items-center gap-1.5 px-1 py-1 hover:text-foreground-muted" title={parent.title}>
        <StatusIcon status={parent.status} />
        <span class="shrink-0 text-foreground-muted">{parent.key}</span>
        <span class="truncate">{parent.title}</span>
      </a>
      {#if editable}
        <Button variant="ghost" size="icon" class="size-7 shrink-0" aria-label="Remove the parent" onclick={() => setParent('')}>
          <X size={14} aria-hidden="true" />
        </Button>
      {/if}
    {/if}
    {#if editable}
      <IssuePicker
        url={candidates}
        placeholder={parent ? 'Change' : 'Set parent'}
        {exclude}
        bind:open
        onpick={(issue) => setParent(issue.id)}
      />
    {:else if !parent}
      <span class="px-1 text-foreground-muted">None</span>
    {/if}
  </div>
</div>
