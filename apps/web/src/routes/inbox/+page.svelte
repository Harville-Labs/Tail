<script lang="ts">
import Archive from "@lucide/svelte/icons/archive";
import CheckCheck from "@lucide/svelte/icons/check-check";
import { Button, toast } from "@sivir-ui/svelte";
import { INBOX_REASON_LABELS, type InboxReason } from "@tail/domain";
import { tick } from "svelte";
import EmptyState from "#lib/components/EmptyState.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import { groupByIssue, inboxCommand } from "#lib/inbox.ts";
import { formatRelative } from "#lib/issues.ts";
import { enhance } from "$app/forms";
import type { PageData, SubmitFunction } from "./$types";

const SHOWN_PER_ISSUE = 3;

let { data }: { data: PageData } = $props();
const groups = $derived(groupByIssue(data.entries));
const unread = $derived(groups.reduce((sum, group) => sum + group.unread, 0));
const now = $derived(new Date());

let selected = $state(0);
const rows: HTMLButtonElement[] = $state([]);
const openForms: HTMLFormElement[] = $state([]);
const archiveForms: HTMLFormElement[] = $state([]);
let readAllForm: HTMLFormElement | undefined = $state();

$effect(() => {
  if (selected >= groups.length) selected = Math.max(0, groups.length - 1);
});

const reportFailure: SubmitFunction = () => {
  return async ({ result, update }) => {
    if (result.type === "failure") {
      toast.error("That didn’t work", { description: String(result.data?.message ?? "") });
    }
    await update();
  };
};

async function move(by: number) {
  if (groups.length === 0) return;
  selected = Math.min(groups.length - 1, Math.max(0, selected + by));
  await tick();
  rows[selected]?.focus();
  rows[selected]?.scrollIntoView({ block: "nearest" });
}

function onkeydown(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const { key, shiftKey, metaKey, ctrlKey, altKey } = event;
  const command = inboxCommand({ key, shiftKey, metaKey, ctrlKey, altKey, target });
  if (!command) return;
  if (command === "open" && target?.closest("form, a, button")) return;
  event.preventDefault();
  switch (command) {
    case "next":
      void move(1);
      return;
    case "previous":
      void move(-1);
      return;
    case "open":
      openForms[selected]?.requestSubmit();
      return;
    case "archive":
      archiveForms[selected]?.requestSubmit();
      return;
    case "read-all":
      if (unread > 0) readAllForm?.requestSubmit();
      return;
  }
}

const reasonLabel = (reason: string) => INBOX_REASON_LABELS[reason as InboxReason] ?? reason;
</script>

<svelte:window {onkeydown} />
<svelte:head><title>{unread > 0 ? `(${unread}) ` : ""}Inbox · Tail</title></svelte:head>

<PageHeader
  title="Inbox"
  subtitle={unread > 0
    ? `${unread} unread. J and K move, Enter opens, E archives.`
    : "Updates on issues you’re assigned, mentioned in, reported, commented on, or watch."}
>
  {#snippet actions()}
    {#if unread > 0}
      <form method="POST" action="?/readAll" use:enhance={reportFailure} bind:this={readAllForm}>
        <Button type="submit" variant="outline" size="sm" class="gap-1.5">
          <CheckCheck size={14} aria-hidden="true" />
          Mark all read
          <kbd class="ml-1">⇧I</kbd>
        </Button>
      </form>
    {/if}
  {/snippet}
</PageHeader>

<div
  class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
>
  {#if groups.length === 0}
    <EmptyState
      title="You’re all caught up"
      description="When someone assigns you, mentions you, or changes an issue you follow, it shows up here."
    />
  {:else}
    <ul class="divide-y divide-border" aria-label="Issues with updates">
      {#each groups as group, i (group.issue.id)}
        <li
          class="group/row flex items-start gap-1 pr-2 transition-colors duration-[var(--motion-duration-hover)] {i ===
          selected
            ? 'bg-secondary/50'
            : ''}"
        >
          <form
            method="POST"
            action="?/open"
            use:enhance={reportFailure}
            bind:this={openForms[i]}
            class="min-w-0 flex-1"
          >
            <input type="hidden" name="issueId" value={group.issue.id} />
            <button
              type="submit"
              bind:this={rows[i]}
              onfocus={() => (selected = i)}
              class="flex w-full min-w-0 flex-col gap-1 px-4 py-3 text-left outline-none hover:bg-secondary/60 focus-visible:bg-secondary/60 focus-visible:shadow-[inset_2px_0_0_var(--color-primary)]"
              aria-label="{group.issue.key} {group.issue.title}{group.unread
                ? `, ${group.unread} unread`
                : ''}"
            >
              <span class="flex w-full min-w-0 items-center gap-2">
                <span
                  class="size-2 shrink-0 rounded-full {group.unread
                    ? 'bg-primary'
                    : 'bg-transparent'}"
                  aria-hidden="true"
                ></span>
                <span class="shrink-0 text-foreground-muted tabular-nums">{group.issue.key}</span>
                <span
                  class="min-w-0 flex-1 truncate {group.unread ? 'font-semibold' : ''}"
                  title={group.issue.title}
                >
                  {group.issue.title}
                </span>
                <span class="hidden shrink-0 text-foreground-muted sm:inline">
                  {group.issue.projectName}
                </span>
              </span>
              {#each group.entries.slice(0, SHOWN_PER_ISSUE) as entry (entry.id)}
                <span
                  class="flex w-full min-w-0 items-baseline gap-2 pl-4 {entry.readAt
                    ? 'text-foreground-muted'
                    : 'font-semibold text-foreground'}"
                >
                  <span class="min-w-0 flex-1 truncate">{entry.actor} {entry.summary}</span>
                  <span
                    class="shrink-0 rounded-full bg-secondary px-2 text-[length:var(--font-size-meta)] font-normal text-foreground-muted"
                  >
                    {reasonLabel(entry.reason)}
                  </span>
                  <time
                    class="shrink-0 font-normal text-foreground-muted tabular-nums"
                    datetime={entry.createdAt.toISOString()}
                  >
                    {formatRelative(entry.createdAt, now)}
                  </time>
                </span>
              {/each}
              {#if group.entries.length > SHOWN_PER_ISSUE}
                <span class="pl-4 text-foreground-muted">
                  and {group.entries.length - SHOWN_PER_ISSUE} earlier
                </span>
              {/if}
            </button>
          </form>
          <form
            method="POST"
            action="?/archive"
            use:enhance={reportFailure}
            bind:this={archiveForms[i]}
            class="pt-2"
          >
            <input type="hidden" name="issueId" value={group.issue.id} />
            <Button
              type="submit"
              variant="ghost"
              size="sm"
              class="text-foreground-muted opacity-60 group-hover/row:opacity-100 focus-visible:opacity-100"
              aria-label="Archive {group.issue.key}"
              title="Archive (E)"
            >
              <Archive size={14} aria-hidden="true" />
            </Button>
          </form>
        </li>
      {/each}
    </ul>
  {/if}
</div>
{#if data.more}
  <p class="mt-3 text-foreground-muted">
    Showing the latest {data.entries.length} updates. Archive issues to see older ones.
  </p>
{/if}
