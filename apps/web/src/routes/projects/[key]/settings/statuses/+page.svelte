<script lang="ts">
import GripVertical from "@lucide/svelte/icons/grip-vertical";
import { Button, Input, toast } from "@sivir-ui/svelte";
import {
  boardOrder,
  CATEGORY_DESCRIPTIONS,
  CATEGORY_LABELS,
  type ProjectStatus,
  removalProblem,
  reorderStatus,
  STATUS_CATEGORIES,
  type StatusCategory,
} from "@tail/domain";
import DeleteStatusDialog from "#lib/components/DeleteStatusDialog.svelte";
import FormError from "#lib/components/FormError.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import StatusIcon from "#lib/components/StatusIcon.svelte";
import { toastFailure } from "#lib/toast-failure.ts";
import { deserialize, enhance, type SubmitFunction } from "$app/forms";
import { invalidateAll } from "$app/navigation";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
let statuses = $derived(data.statuses);
let editing = $state<string | null>(null);
let draft = $state({ name: "", color: "" });

function edit(status: ProjectStatus) {
  draft = { name: status.name, color: status.color };
  editing = status.id;
}
let adding = $state<StatusCategory | null>(null);
let dragging = $state<ProjectStatus | null>(null);
let announcement = $state("");

const groups = $derived(STATUS_CATEGORIES.map((category) => ({
  category,
  statuses: statuses.filter((s) => s.category === category),
})));
const count = (status: ProjectStatus) => data.issueCounts[status.id] ?? 0;

async function reorder(status: ProjectStatus, index: number, refocus = false) {
  const moves = reorderStatus(statuses, status.id, index);
  const before = statuses;
  const position = new Map(moves.map((m) => [m.id, m.position]));
  statuses = boardOrder(
    statuses.map((s) => ({ ...s, position: position.get(s.id) ?? s.position })),
  );
  if (statuses.map((s) => s.id).join() === before.map((s) => s.id).join()) return;
  announcement = `${status.name} moved to position ${(position.get(status.id) ?? 0) + 1}.`;
  if (refocus) queueMicrotask(() => document.getElementById(`handle-${status.id}`)?.focus());
  const body = new FormData();
  body.set("id", status.id);
  body.set("index", String(index));
  const response = await fetch("?/reorder", {
    method: "POST",
    body,
    headers: { "x-sveltekit-action": "true" },
  });
  const result = deserialize(await response.text());
  if (result.type !== "success") {
    statuses = before;
    toast.error(`Couldn't move ${status.name}`, {
      description: result.type === "failure" ? String(result.data?.message) : "Try again.",
    });
  }
  await invalidateAll();
}

function onHandleKey(event: KeyboardEvent, status: ProjectStatus, index: number) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  event.preventDefault();
  void reorder(status, index + (event.key === "ArrowUp" ? -1 : 1), true);
}

const keep: SubmitFunction =
  () =>
  async ({ result, update }) => {
    if (!toastFailure(result, "Couldn't save the status")) {
      editing = null;
      adding = null;
    }
    await update({ reset: false });
  };
</script>

<svelte:head><title>Statuses · {data.project.name} · Tail</title></svelte:head>

<p class="sr-only" aria-live="polite">{announcement}</p>

<SettingsSection
  title="Statuses"
  description="Each status belongs to a category, and Tail works from the category: sync, pull requests, triage, and closing an issue. Rename, add, or reorder statuses freely. The first status in a category is the one Tail moves issues to."
>
  <FormError message={form?.message} />
  <div class="flex flex-col gap-6">
    {#each groups as group (group.category)}
      <section aria-labelledby="category-{group.category}" class="flex flex-col gap-2">
        <header class="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 id="category-{group.category}" class="font-medium">
              {CATEGORY_LABELS[group.category]}
            </h3>
            <p class="text-foreground-muted">{CATEGORY_DESCRIPTIONS[group.category]}</p>
          </div>
          <Button size="sm" variant="ghost" onclick={() => (adding = group.category)}>
            Add status
          </Button>
        </header>
        <ul
          class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
        >
          {#each group.statuses as status, index (status.id)}
            <li
              class="flex flex-wrap items-center gap-3 px-3 py-2 {dragging?.id === status.id
                ? 'opacity-40'
                : ''}"
              ondragover={(e) => {
                if (dragging?.category === status.category) e.preventDefault();
              }}
              ondrop={(e) => {
                e.preventDefault();
                const moving = dragging;
                dragging = null;
                if (moving && moving.category === status.category) void reorder(moving, index);
              }}
            >
              {#if editing === status.id}
                <form
                  method="POST"
                  action="?/update"
                  class="flex flex-1 flex-wrap items-end gap-2"
                  use:enhance={keep}
                >
                  <input type="hidden" name="id" value={status.id} />
                  <input
                    type="color"
                    name="color"
                    bind:value={draft.color}
                    aria-label="Color"
                    class="h-9 w-10 cursor-pointer rounded-md bg-transparent"
                  />
                  <div class="min-w-0 flex-1 basis-40">
                    <Input
                      name="name"
                      aria-label="Name"
                      bind:value={draft.name}
                      required
                      maxlength={40}
                    />
                  </div>
                  <Button type="submit" size="sm">Save</Button>
                  <Button type="button" size="sm" variant="ghost" onclick={() => (editing = null)}>
                    Cancel
                  </Button>
                </form>
              {:else}
                <button
                  id="handle-{status.id}"
                  type="button"
                  draggable="true"
                  class="cursor-grab rounded-sm p-1 text-foreground-muted active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
                  aria-label="Reorder {status.name}. Use the up and down arrow keys."
                  disabled={group.statuses.length < 2}
                  ondragstart={(e) => {
                    dragging = status;
                    e.dataTransfer?.setData("text/plain", status.id);
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                  }}
                  ondragend={() => (dragging = null)}
                  onkeydown={(e) => onHandleKey(e, status, index)}
                >
                  <GripVertical size={14} aria-hidden="true" />
                </button>
                <div class="flex min-w-0 flex-1 items-center gap-2">
                  <StatusIcon {status} label />
                  {#if index === 0 && group.statuses.length > 1}
                    <span class="text-xs text-foreground-muted">Default</span>
                  {/if}
                </div>
                <span class="text-foreground-muted tabular-nums">
                  {count(status)} {count(status) === 1 ? "issue" : "issues"}
                </span>
                <Button size="sm" variant="ghost" onclick={() => edit(status)}>Edit</Button>
                <DeleteStatusDialog
                  {status}
                  {statuses}
                  issueCount={count(status)}
                  blocked={removalProblem(statuses, status.id, 0, null)}
                />
              {/if}
            </li>
          {:else}
            <li class="px-3 py-2 text-foreground-muted">
              No {CATEGORY_LABELS[group.category].toLowerCase()} statuses.
            </li>
          {/each}
        </ul>
        {#if adding === group.category}
          <form
            method="POST"
            action="?/create"
            class="flex flex-wrap items-end gap-2"
            use:enhance={keep}
          >
            <input type="hidden" name="category" value={group.category} />
            <input
              type="color"
              name="color"
              value="#8b8d98"
              aria-label="Color"
              class="h-9 w-10 cursor-pointer rounded-md bg-transparent"
            />
            <div class="min-w-0 flex-1 basis-40">
              <Input
                name="name"
                aria-label="New {CATEGORY_LABELS[group.category].toLowerCase()} status name"
                placeholder="Name"
                required
                maxlength={40}
                autocomplete="off"
              />
            </div>
            <Button type="submit" size="sm">Add</Button>
            <Button type="button" size="sm" variant="ghost" onclick={() => (adding = null)}>
              Cancel
            </Button>
          </form>
        {/if}
      </section>
    {/each}
  </div>
</SettingsSection>
