<script lang="ts">
import { Markdown } from '@sivir-ui/svelte';
import type { ComponentProps } from 'svelte';
import type { ActivityEntry } from '#lib/activity.ts';
import AttachmentList from '#lib/components/AttachmentList.svelte';
import { formatDate, formatRelative } from '#lib/issues.ts';

type Comment = {
  id: string;
  author: { name: string } | null;
  externalAuthor: string | null;
  body: string;
  source: string;
  createdAt: Date;
};

type Attached = ComponentProps<typeof AttachmentList>['attachments'][number] & {
  commentId: string | null;
};

let {
  comments,
  activity,
  attachments,
}: { comments: Comment[]; activity: ActivityEntry[]; attachments: Attached[] } = $props();

type Item =
  | { kind: 'comment'; at: Date; comment: Comment }
  | { kind: 'event'; at: Date; entry: ActivityEntry };

const items = $derived(
  [
    ...comments.map((comment): Item => ({ kind: 'comment', at: comment.createdAt, comment })),
    ...activity.map((entry): Item => ({ kind: 'event', at: entry.at, entry })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime()),
);
const now = new Date();
</script>

<ol class="flex flex-col gap-3">
  {#each items as item (item.kind === 'comment' ? item.comment.id : item.entry.id)}
    {#if item.kind === 'comment'}
      {@const c = item.comment}
      <li class="rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]">
        <p class="mb-2 flex flex-wrap items-baseline gap-x-2 text-foreground-muted">
          <span class="font-medium text-foreground">{c.author?.name ?? c.externalAuthor ?? 'Someone'}</span>
          {#if c.source === 'github' || c.source === 'gitlab'}<span>via {c.source === 'github' ? 'GitHub' : 'GitLab'}</span>{/if}
          <time datetime={c.createdAt.toISOString()} title={formatDate(c.createdAt)}>{formatRelative(c.createdAt, now)}</time>
        </p>
        <Markdown content={c.body} />
        <AttachmentList attachments={attachments.filter((a) => a.commentId === c.id)} />
      </li>
    {:else}
      <li class="px-4 text-foreground-muted">
        <span class="font-medium text-foreground">{item.entry.actor}</span>
        {item.entry.text}
        <span aria-hidden="true">·</span>
        <time datetime={item.at.toISOString()} title={formatDate(item.at)}>{formatRelative(item.at, now)}</time>
      </li>
    {/if}
  {/each}
</ol>
