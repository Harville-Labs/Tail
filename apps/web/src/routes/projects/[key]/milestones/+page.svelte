<script lang="ts">
import { Button, Input, Textarea } from "@sivir-ui/svelte";
import { allowed } from "#lib/access.ts";
import DueDate from "#lib/components/DueDate.svelte";
import EmptyState from "#lib/components/EmptyState.svelte";
import FormError from "#lib/components/FormError.svelte";
import MilestoneProgress from "#lib/components/MilestoneProgress.svelte";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const base = $derived(`/projects/${data.project.key}/milestones`);
const canManage = $derived(allowed(data.project.role, "milestone.manage"));
const groups = $derived(
  [
    { state: "open", title: "Open", milestones: data.milestones.filter((m) => m.state === "open") },
    {
      state: "closed",
      title: "Closed",
      milestones: data.milestones.filter((m) => m.state === "closed"),
    },
  ].filter((group) => group.milestones.length > 0),
);
let creating = $state(false);
</script>

<svelte:head><title>Milestones · {data.project.name} · Tail</title></svelte:head>

<div class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
  <div class="flex min-w-0 flex-col gap-6">
    {#if groups.length === 0}
      <div
        class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
      >
        <EmptyState
          title="No milestones yet"
          description={canManage
            ? "A milestone groups issues toward a release or a date. Create the first one here."
            : "A maintainer creates milestones to group issues toward a release or a date."}
        />
      </div>
    {/if}
    {#each groups as group (group.state)}
      <section aria-labelledby="milestones-{group.state}" class="flex flex-col gap-2">
        <h2 id="milestones-{group.state}" class="font-medium text-foreground-muted">
          {group.title} <span class="tabular-nums">{group.milestones.length}</span>
        </h2>
        <ul
          class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
        >
          {#each group.milestones as milestone (milestone.id)}
            <li>
              <a
                href="{base}/{milestone.id}"
                class="grid gap-3 px-4 py-3 transition-colors duration-[var(--motion-duration-hover)] hover:bg-secondary/60 sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-center"
              >
                <span class="flex min-w-0 flex-col gap-1">
                  <span class="truncate font-medium">{milestone.title}</span>
                  <span class="text-xs">
                    {#if milestone.dueDate}
                      <DueDate dueDate={milestone.dueDate} closed={milestone.state === "closed"} />
                    {:else}
                      <span class="text-foreground-muted">No due date</span>
                    {/if}
                  </span>
                </span>
                <MilestoneProgress progress={milestone.progress} />
              </a>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>

  {#if canManage}
    <section aria-labelledby="new-milestone" class="order-first flex flex-col gap-3 lg:order-none">
      <h2 id="new-milestone" class="font-medium">New milestone</h2>
      <form
        method="POST"
        action="?/create"
        class="flex flex-col gap-3"
        use:enhance={() => {
          creating = true;
          return async ({ update }) => {
            creating = false;
            await update();
          };
        }}
      >
        <FormError message={form?.message} />
        <Input
          label="Title"
          name="title"
          required
          maxlength={255}
          autocomplete="off"
          value={form?.values?.title ?? ""}
        />
        <Input label="Due date" name="dueDate" type="date" value={form?.values?.dueDate ?? ""} />
        <Textarea
          label="Description"
          name="description"
          rows={3}
          autoresize
          value={form?.values?.description ?? ""}
        />
        <div><Button type="submit" loading={creating}>Create milestone</Button></div>
      </form>
    </section>
  {/if}
</div>
