<script lang="ts">
import { AlertDialog, Button, Markdown, Textarea } from "@sivir-ui/svelte";
import type { ComponentProps } from "svelte";
import type { TimelineComment } from "#lib/activity.ts";
import AttachmentList from "#lib/components/AttachmentList.svelte";
import { formatDate, formatRelative } from "#lib/issues.ts";
import { toastFailure } from "#lib/toast-failure.ts";
import { enhance } from "$app/forms";

let {
  comment,
  attachments,
  now,
  editable,
  deletable,
  synced,
}: {
  comment: TimelineComment;
  attachments: ComponentProps<typeof AttachmentList>["attachments"];
  now: Date;
  editable: boolean;
  deletable: boolean;
  /** Whether the issue has copies on GitHub or GitLab, which a deletion reaches too. */
  synced: boolean;
} = $props();

const formId = $props.id();
let editing = $state(false);
let saving = $state(false);
const edited = $derived(comment.updatedAt.getTime() - comment.createdAt.getTime() > 1000);
</script>

<div
  class="rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
>
  <div class="mb-2 flex flex-wrap items-baseline gap-x-2 text-foreground-muted">
    <span class="font-medium text-foreground">
      {comment.author?.name ?? comment.externalAuthor ?? "Someone"}
    </span>
    {#if comment.source === "github" || comment.source === "gitlab"}<span>
        via {comment.source === "github" ? "GitHub" : "GitLab"}
      </span>{/if}
    <time datetime={comment.createdAt.toISOString()} title={formatDate(comment.createdAt)}>
      {formatRelative(comment.createdAt, now)}
    </time>
    {#if edited}<span title="Edited {formatDate(comment.updatedAt)}">edited</span>{/if}
    {#if (editable || deletable) && !editing}
      <span class="ml-auto flex gap-1">
        {#if editable}
          <Button
            variant="ghost"
            size="sm"
            aria-label="Edit comment"
            onclick={() => (editing = true)}
          >
            Edit
          </Button>
        {/if}
        {#if deletable}
          <form
            method="POST"
            action="?/deleteComment"
            id="delete-comment-{formId}"
            hidden
            use:enhance={() =>
              async ({ result, update }) => {
                if (!toastFailure(result, "Couldn't delete the comment")) await update();
              }}
          >
            <input type="hidden" name="commentId" value={comment.id} />
          </form>
          <AlertDialog.Root error>
            <AlertDialog.Trigger variant="ghost" size="sm" aria-label="Delete comment">
              Delete
            </AlertDialog.Trigger>
            <AlertDialog.Content>
              <AlertDialog.Header>
                <AlertDialog.Title>Delete this comment?</AlertDialog.Title>
                <AlertDialog.Description>
                  {synced
                    ? "It is deleted here and its synced copies on GitHub and GitLab are deleted too. It can’t be undone."
                    : "It can’t be undone."}
                </AlertDialog.Description>
              </AlertDialog.Header>
              <AlertDialog.Footer>
                <AlertDialog.Exit variant="ghost">Keep it</AlertDialog.Exit>
                <AlertDialog.Confirm type="submit" form="delete-comment-{formId}">
                  Delete comment
                </AlertDialog.Confirm>
              </AlertDialog.Footer>
            </AlertDialog.Content>
          </AlertDialog.Root>
        {/if}
      </span>
    {/if}
  </div>
  {#if editing}
    <form
      method="POST"
      action="?/editComment"
      class="flex flex-col gap-3"
      use:enhance={() => {
        saving = true;
        return async ({ result, update }) => {
          saving = false;
          if (toastFailure(result, "Couldn't save the comment")) return;
          editing = false;
          await update();
        };
      }}
    >
      <input type="hidden" name="commentId" value={comment.id} />
      <Textarea
        label="Edit comment"
        name="body"
        value={comment.body}
        rows={4}
        autoresize
        required
        description={synced
          ? "Markdown is supported. Synced copies get the new text."
          : "Markdown is supported."}
        onkeydown={(e) => {
          if (e.key === "Escape") editing = false;
        }}
      />
      <div class="flex gap-2">
        <Button type="submit" size="sm" loading={saving}>Save comment</Button>
        <Button type="button" size="sm" variant="ghost" onclick={() => (editing = false)}>
          Cancel
        </Button>
      </div>
    </form>
  {:else}
    <Markdown content={comment.body} />
    <AttachmentList {attachments} />
  {/if}
</div>
