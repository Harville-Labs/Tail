<script lang="ts">
import type { ComponentProps } from "svelte";
import type { ActivityEntry, TimelineComment as Comment } from "#lib/activity.ts";
import AttachmentList from "#lib/components/AttachmentList.svelte";
import CommentCard from "#lib/components/CommentCard.svelte";
import { formatDate, formatRelative } from "#lib/issues.ts";

type Attached = ComponentProps<typeof AttachmentList>["attachments"][number] & {
  commentId: string | null;
};

let {
  comments,
  activity,
  attachments,
  canEdit = () => false,
  canDelete = () => false,
  synced = false,
}: {
  comments: Comment[];
  activity: ActivityEntry[];
  attachments: Attached[];
  canEdit?: (comment: Comment) => boolean;
  canDelete?: (comment: Comment) => boolean;
  synced?: boolean;
} = $props();

type Item =
  | { kind: "comment"; at: Date; comment: Comment }
  | { kind: "event"; at: Date; entry: ActivityEntry };

const items = $derived(
  [
    ...comments.map((comment): Item => ({ kind: "comment", at: comment.createdAt, comment })),
    ...activity.map((entry): Item => ({ kind: "event", at: entry.at, entry })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime()),
);
const now = new Date();
</script>

<ol
  class="relative flex flex-col gap-4 before:absolute before:top-2 before:bottom-2 before:left-[11px] before:w-px before:bg-border before:content-['']"
>
  {#each items as item (item.kind === "comment" ? item.comment.id : item.entry.id)}
    {#if item.kind === "comment"}
      {@const c = item.comment}
      <li class="relative pl-8">
        <span
          aria-hidden="true"
          class="absolute top-5 left-[6px] size-[13px] rounded-full bg-primary ring-4 ring-card"
        ></span>
        <CommentCard
          comment={c}
          attachments={attachments.filter((a) => a.commentId === c.id)}
          {now}
          editable={canEdit(c)}
          deletable={canDelete(c)}
          {synced}
        />
      </li>
    {:else}
      <li class="relative pl-8 text-foreground-muted">
        <span
          aria-hidden="true"
          class="absolute top-[0.55em] left-[7.5px] size-[8px] rounded-full bg-border-strong ring-4 ring-card"
        ></span>
        <span class="font-medium text-foreground">{item.entry.actor}</span>
        {item.entry.text}
        <span aria-hidden="true">·</span>
        <time datetime={item.at.toISOString()} title={formatDate(item.at)}>
          {formatRelative(item.at, now)}
        </time>
      </li>
    {/if}
  {/each}
</ol>
