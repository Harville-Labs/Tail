<script lang="ts">
import ArrowLeft from "@lucide/svelte/icons/arrow-left";
import { Button, Input, Markdown, Textarea } from "@sivir-ui/svelte";
import { CATEGORY_LABELS, EMPTY_FILTERS, filtersToSearch } from "@tail/domain";
import { allowed } from "#lib/access.ts";
import { issuesByCategory } from "#lib/board.ts";
import ConfirmAction from "#lib/components/ConfirmAction.svelte";
import DueDate from "#lib/components/DueDate.svelte";
import EmptyState from "#lib/components/EmptyState.svelte";
import FormError from "#lib/components/FormError.svelte";
import IssueRow from "#lib/components/IssueRow.svelte";
import MilestoneProgress from "#lib/components/MilestoneProgress.svelte";
import { toastFailure } from "#lib/toast-failure.ts";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const milestone = $derived(data.milestone);
const base = $derived(`/projects/${data.project.key}`);
const canManage = $derived(allowed(data.project.role, "milestone.manage"));
const groups = $derived(issuesByCategory(data.statuses, data.issues));
const listHref = $derived(
  `${base}${filtersToSearch({ ...EMPTY_FILTERS, state: "all", milestone: milestone.title })}`,
);
let editing = $state(false);
let saving = $state(false);
</script>

<svelte:head>
  <title>{milestone.title} · Milestones · {data.project.name} · Tail</title>
</svelte:head>

<a
  href="{base}/milestones"
  class="mb-4 inline-flex items-center gap-1 text-foreground-muted hover:text-foreground"
>
  <ArrowLeft size={14} aria-hidden="true" /> Milestones
</a>

<div class="flex flex-col gap-6">
  {#if editing}
    <form
      method="POST"
      action="?/update"
      class="flex max-w-2xl flex-col gap-3"
      use:enhance={() => {
        saving = true;
        return async ({ result, update }) => {
          saving = false;
          if (result.type === "success") editing = false;
          await update({ reset: false });
        };
      }}
    >
      <FormError message={form?.message} />
      <Input label="Title" name="title" required maxlength={255} value={milestone.title} />
      <Input label="Due date" name="dueDate" type="date" value={milestone.dueDate ?? ""} />
      <Textarea
        label="Description"
        name="description"
        rows={4}
        autoresize
        value={milestone.description}
        description="Markdown is supported."
      />
      <div class="flex gap-2">
        <Button type="submit" loading={saving}>Save</Button>
        <Button type="button" variant="ghost" onclick={() => (editing = false)}>Cancel</Button>
      </div>
    </form>
  {:else}
    <header class="flex flex-wrap items-start gap-4">
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h1 class="text-title font-semibold break-words">
          {milestone.title}
          {#if milestone.state === "closed"}<span
              class="ml-2 align-middle text-sm font-normal text-foreground-muted"
            >
              Closed
            </span>{/if}
        </h1>
        <p>
          {#if milestone.dueDate}
            <DueDate dueDate={milestone.dueDate} closed={milestone.state === "closed"} />
          {:else}
            <span class="text-foreground-muted">No due date</span>
          {/if}
        </p>
      </div>
      {#if canManage}
        <div class="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" onclick={() => (editing = true)}>Edit</Button>
          <form
            method="POST"
            action="?/state"
            use:enhance={() =>
              async ({ result, update }) => {
                toastFailure(result, "Couldn't change the milestone");
                await update();
              }}
          >
            <input
              type="hidden"
              name="state"
              value={milestone.state === "open" ? "closed" : "open"}
            />
            <Button type="submit" variant="outline" size="sm">
              {milestone.state === "open" ? "Close milestone" : "Reopen milestone"}
            </Button>
          </form>
          <ConfirmAction
            action="?/remove"
            trigger="Delete"
            title="Delete the {milestone.title} milestone?"
            description="Its issues stay, without a milestone. This can't be undone."
            confirm="Delete milestone"
          >
            {#snippet fields()}<input type="hidden" name="id" value={milestone.id} />{/snippet}
          </ConfirmAction>
        </div>
      {/if}
    </header>
    {#if milestone.description.trim()}
      <Markdown content={milestone.description} />
    {/if}
  {/if}

  <section aria-label="Progress" class="max-w-xl">
    <MilestoneProgress progress={milestone.progress} />
  </section>

  <section aria-labelledby="milestone-issues" class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-3">
      <h2 id="milestone-issues" class="flex-1 font-medium">Issues</h2>
      <a href={listHref} class="text-primary underline-offset-2 hover:underline">
        Open in the issue list
      </a>
    </div>
    {#if groups.length === 0}
      <div
        class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
      >
        <EmptyState
          title="No issues in this milestone"
          description="Set the milestone on an issue from the issue's page."
        />
      </div>
    {/if}
    {#each groups as group (group.category)}
      <div class="flex flex-col gap-2" role="group" aria-labelledby="group-{group.category}">
        <h3 id="group-{group.category}" class="text-sm font-medium text-foreground-muted">
          {CATEGORY_LABELS[group.category]} <span class="tabular-nums">{group.issues.length}</span>
        </h3>
        <ul
          class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
        >
          {#each group.issues as issue (issue.id)}
            <li><IssueRow {issue} href="{base}/issues/{issue.number}" showMilestone={false} /></li>
          {/each}
        </ul>
      </div>
    {/each}
    {#if data.more}
      <p class="text-foreground-muted">
        This milestone has more issues than fit here. <a
          href={listHref}
          class="text-primary underline-offset-2 hover:underline"
        >
          See them all in the issue list.
        </a>
      </p>
    {/if}
  </section>
</div>
