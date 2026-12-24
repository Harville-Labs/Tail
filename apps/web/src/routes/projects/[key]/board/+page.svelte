<script lang="ts">
import { Button, toast } from "@sivir-ui/svelte";
import {
  CATEGORY_LABELS,
  cycleLabel,
  filtersToSearch,
  formatPoints,
  type ProjectStatus,
  sumEstimates,
} from "@tail/domain";
import { tick, untrack } from "svelte";
import { allowed } from "#lib/access.ts";
import {
  byCategory,
  type MoveResult,
  moveCard,
  neighbourStatus,
  settleMove,
  shiftCount,
  showsCategoryHeading,
  toColumns,
} from "#lib/board.ts";
import BoardCard from "#lib/components/BoardCard.svelte";
import FilterBar from "#lib/components/FilterBar.svelte";
import StatusIcon from "#lib/components/StatusIcon.svelte";
import ViewsControl from "#lib/components/ViewsControl.svelte";
import { fetchMore, fetchPages } from "#lib/load-more.ts";
import { appendPage } from "#lib/paging.ts";
import { deserialize } from "$app/forms";
import { invalidateAll } from "$app/navigation";
import type { PageData } from "./$types";

type Issue = PageData["issues"][number];

let { data }: { data: PageData } = $props();

let cards = $derived(data.issues);
let counts = $derived(data.counts);
let cursors = $derived(data.cursors);
let loadingColumns = $state<ReadonlySet<string>>(new Set());
let pending = $state<ReadonlySet<string>>(new Set());
let dragging = $state<string | null>(null);
let over = $state<string | null>(null);
let announcement = $state("");
let loaded = $state<{ base: PageData; counts: Partial<Record<string, number>> } | null>(null);

const columnSearch = (filters: PageData["filters"], status: ProjectStatus) =>
  filtersToSearch({ ...filters, status: [status.id] });

$effect(() => {
  const current = data;
  const previous = untrack(() => loaded);
  if (!previous || previous.base === current) return;
  if (filtersToSearch(previous.base.filters) !== filtersToSearch(current.filters)) {
    loaded = null;
    return;
  }
  loaded = { base: current, counts: previous.counts };
  for (const status of current.statuses) {
    const count = previous.counts[status.id] ?? 0;
    const cursor = current.cursors[status.id];
    if (count === 0 || cursor == null) continue;
    void fetchPages<Issue>(columnSearch(current.filters, status), cursor, count).then((result) => {
      if (data !== current || result.kind === "failed") return;
      cards = appendPage(cards, result.issues);
      cursors = { ...cursors, [status.id]: result.cursor };
    });
  }
});

const canMove = $derived(allowed(data.project.role, "issue.triage"));
const statuses = $derived(
  data.filters.status.length
    ? data.statuses.filter((s) => data.filters.status.includes(s.id))
    : data.statuses,
);
const columns = $derived(toColumns(statuses, cards, data.filters.sort));
const groups = $derived(byCategory(statuses));
const base = $derived(`/projects/${data.project.key}`);

async function send(id: string, status: ProjectStatus, version: number): Promise<MoveResult> {
  const body = new FormData();
  body.set("id", id);
  body.set("status", status.id);
  body.set("version", String(version));
  try {
    const response = await fetch("?/move", {
      method: "POST",
      body,
      headers: { "x-sveltekit-action": "true" },
    });
    const result = deserialize(await response.text());
    if (result.type === "success") return { kind: "moved", version: Number(result.data?.version) };
    const message =
      result.type === "failure" ? String(result.data?.message) : "The move was not saved.";
    return result.type === "failure" && result.status === 409
      ? { kind: "conflict", message }
      : { kind: "failed", message };
  } catch {
    return { kind: "failed", message: "Tail could not be reached. Check your connection." };
  }
}

async function move(id: string, status: ProjectStatus, refocus = false) {
  const previous = cards.find((c) => c.id === id);
  if (!canMove || !previous || previous.status.id === status.id || pending.has(id)) return;
  cards = [...moveCard(cards, id, { ...status })];
  counts = shiftCount(counts, previous.status.id, status.id);
  pending = new Set([...pending, id]);
  announcement = `${previous.key} moved to ${status.name}.`;
  if (refocus) {
    await tick();
    document.querySelector<HTMLElement>(`[data-card="${id}"]`)?.focus();
  }
  const result = await send(id, status, previous.version);
  cards = [...settleMove(cards, previous, result)];
  if (result.kind !== "moved") counts = shiftCount(counts, status.id, previous.status.id);
  pending = new Set([...pending].filter((p) => p !== id));
  if (result.kind === "conflict") {
    announcement = `${previous.key} went back to ${previous.status.name}. ${result.message}`;
    toast.warning(`${previous.key} was not moved`, {
      description: `${result.message} The board now shows the latest version.`,
    });
    await invalidateAll();
  } else if (result.kind === "failed") {
    announcement = `${previous.key} went back to ${previous.status.name}.`;
    toast.error(`Couldn't move ${previous.key}`, { description: result.message });
  }
}

const canPlanCycle = $derived(
  data.cycleSettings.enabled && allowed(data.project.role, "issue.edit"),
);
const cycleChoices = $derived(
  data.cycles
    .filter((c) => c.state !== "past")
    .map((c) => ({
      id: c.id,
      label: `${cycleLabel(c)}${c.state === "current" ? " (current)" : ""}`,
    })),
);

async function moveToCycle(card: Issue, cycleId: string | null) {
  const body = new FormData();
  body.set("id", card.id);
  body.set("cycle", cycleId ?? "");
  body.set("version", String(card.version));
  const choice = cycleChoices.find((c) => c.id === cycleId)?.label ?? "no cycle";
  try {
    const response = await fetch("?/cycle", {
      method: "POST",
      body,
      headers: { "x-sveltekit-action": "true" },
    });
    const result = deserialize(await response.text());
    if (result.type === "failure") {
      toast.error(`Couldn't move ${card.key}`, { description: String(result.data?.message) });
    } else {
      announcement = `${card.key} moved to ${choice}.`;
    }
  } catch {
    toast.error(`Couldn't move ${card.key}`, {
      description: "Tail could not be reached. Check your connection.",
    });
  }
  await invalidateAll();
}

async function more(status: ProjectStatus) {
  const cursor = cursors[status.id];
  if (cursor == null || loadingColumns.has(status.id)) return;
  const from = data;
  loadingColumns = new Set([...loadingColumns, status.id]);
  const result = await fetchMore<Issue>(columnSearch(from.filters, status), cursor);
  loadingColumns = new Set([...loadingColumns].filter((s) => s !== status.id));
  if (from !== data) return;
  if (result.kind === "failed") {
    toast.error(`Couldn't load more ${status.name} issues`, {
      description: result.message,
    });
    return;
  }
  cards = appendPage(cards, result.issues);
  cursors = { ...cursors, [status.id]: result.cursor };
  const counts = loaded?.counts ?? {};
  loaded = {
    base: from,
    counts: { ...counts, [status.id]: (counts[status.id] ?? 0) + result.issues.length },
  };
}

function onCardKey(event: KeyboardEvent, id: string, statusId: string) {
  if (!event.shiftKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
  event.preventDefault();
  const next = neighbourStatus(statuses, statusId, event.key === "ArrowLeft" ? -1 : 1);
  if (next) void move(id, next, true);
}
</script>

<svelte:head><title>Board · {data.project.name} · Tail</title></svelte:head>

<FilterBar
  filters={data.filters}
  members={data.members}
  labels={data.labels}
  milestones={data.milestones}
  cycles={data.cycleSettings.enabled ? data.cycles : []}
  statuses={data.statuses}
  showState={false}
>
  {#snippet leading()}
    <ViewsControl
      views={data.views}
      activeView={data.activeView}
      canShare={allowed(data.project.role, "view.manage_shared")}
    />
  {/snippet}
</FilterBar>

{#if canMove}
  <p class="mb-3 text-foreground-muted">
    Drag a card to another column, or focus a card and press <kbd>Shift</kbd> <kbd>←</kbd> /
    <kbd>→</kbd>.
  </p>
{/if}
<p class="sr-only" aria-live="polite">{announcement}</p>

<div class="relative -mx-4 overflow-x-auto px-4 pb-4 md:-mx-8 md:px-8">
  <ol class="flex min-w-max gap-5" aria-label="Board">
    {#each groups as group (group.category)}
      <li class="flex flex-col gap-1.5" aria-labelledby="category-{group.category}">
        <h2
          id="category-{group.category}"
          class="px-2 text-sm font-medium select-none {showsCategoryHeading(group)
            ? 'text-foreground-muted'
            : 'text-transparent'}"
        >
          {CATEGORY_LABELS[group.category]}
        </h2>
        <ol class="flex gap-3">
          {#each group.statuses as status (status.id)}
            {@const points = sumEstimates(columns.get(status.id) ?? [])}
            <li
              aria-labelledby="column-{status.id}"
              class="flex w-72 shrink-0 flex-col rounded-[var(--radius-lg)] bg-secondary/50 p-2 transition-colors duration-[var(--motion-duration-hover)] {over ===
                status.id && dragging
                ? 'bg-[var(--color-drop-target)]'
                : ''}"
              ondragover={(e) => {
                if (!dragging) return;
                e.preventDefault();
                over = status.id;
              }}
              ondragleave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) over = null;
              }}
              ondrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer?.getData("text/plain") || dragging;
                over = null;
                dragging = null;
                if (id) void move(id, status);
              }}
            >
              <h3 id="column-{status.id}" class="flex items-center gap-2 px-2 py-1.5 font-medium">
                <StatusIcon {status} />
                {status.name}
                <span class="text-foreground-muted tabular-nums">{counts[status.id] ?? 0}</span>
                {#if points !== null}
                  <span
                    class="ml-auto text-xs font-normal text-foreground-muted tabular-nums"
                    title="Estimate of the cards shown"
                  >
                    {formatPoints(points)}
                  </span>
                {/if}
              </h3>
              <ul class="flex min-h-16 flex-col gap-2">
                {#each columns.get(status.id) ?? [] as card (card.id)}
                  <li>
                    <BoardCard
                      issue={card}
                      href="{base}/issues/{card.number}"
                      {statuses}
                      movable={canMove}
                      busy={pending.has(card.id)}
                      dragging={dragging === card.id}
                      ondragstart={(e) => {
                        dragging = card.id;
                        e.dataTransfer?.setData("text/plain", card.id);
                        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                      }}
                      ondragend={() => {
                        dragging = null;
                        over = null;
                      }}
                      onkeydown={(e) => onCardKey(e, card.id, card.status.id)}
                      onmove={(next) => move(card.id, next, true)}
                      cycles={canPlanCycle ? cycleChoices : []}
                      oncycle={(cycleId) => moveToCycle(card, cycleId)}
                    />
                  </li>
                {/each}
              </ul>
              {#if cursors[status.id] != null}
                <Button
                  class="mt-2 w-full"
                  variant="ghost"
                  size="sm"
                  loading={loadingColumns.has(status.id)}
                  aria-label="Load more {status.name} issues"
                  onclick={() => more(status)}
                >
                  Load more
                </Button>
              {/if}
            </li>
          {/each}
        </ol>
      </li>
    {/each}
  </ol>
</div>
