<script lang="ts">
import { Button, toast } from '@sivir-ui/svelte';
import { ISSUE_STATUSES, type IssueStatus } from '@tail/domain';
import { tick, untrack } from 'svelte';
import { allowed } from '#lib/access.ts';
import {
  type MoveResult,
  moveCard,
  neighbourStatus,
  settleMove,
  shiftCount,
  toColumns,
} from '#lib/board.ts';
import BoardCard from '#lib/components/BoardCard.svelte';
import FilterBar from '#lib/components/FilterBar.svelte';
import StatusIcon from '#lib/components/StatusIcon.svelte';
import { filtersToSearch } from '#lib/filters.ts';
import { STATUS_LABELS } from '#lib/issues.ts';
import { fetchMore, fetchPages } from '#lib/load-more.ts';
import { appendPage } from '#lib/paging.ts';
import { deserialize } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import type { PageData } from './$types';

type Issue = PageData['issues'][number];

let { data }: { data: PageData } = $props();

let cards = $derived(data.issues);
let counts = $derived(data.counts);
let cursors = $derived(data.cursors);
let loadingColumns = $state<ReadonlySet<IssueStatus>>(new Set());
let pending = $state<ReadonlySet<string>>(new Set());
let dragging = $state<string | null>(null);
let over = $state<IssueStatus | null>(null);
let announcement = $state('');
let loaded = $state<{ base: PageData; counts: Partial<Record<IssueStatus, number>> } | null>(null);

const columnSearch = (filters: PageData['filters'], status: IssueStatus) =>
  filtersToSearch({ ...filters, status: [status] });

$effect(() => {
  const current = data;
  const previous = untrack(() => loaded);
  if (!previous || previous.base === current) return;
  if (filtersToSearch(previous.base.filters) !== filtersToSearch(current.filters)) {
    loaded = null;
    return;
  }
  loaded = { base: current, counts: previous.counts };
  for (const status of ISSUE_STATUSES) {
    const count = previous.counts[status] ?? 0;
    const cursor = current.cursors[status];
    if (count === 0 || cursor == null) continue;
    void fetchPages<Issue>(columnSearch(current.filters, status), cursor, count).then((result) => {
      if (data !== current || result.kind === 'failed') return;
      cards = appendPage(cards, result.issues);
      cursors = { ...cursors, [status]: result.cursor };
    });
  }
});

const canMove = $derived(allowed(data.project.role, 'issue.triage'));
const columns = $derived(toColumns(cards));
const statuses = $derived(
  data.filters.status.length
    ? ISSUE_STATUSES.filter((s) => data.filters.status.includes(s))
    : ISSUE_STATUSES,
);
const base = $derived(`/projects/${data.project.key}`);

async function send(id: string, status: IssueStatus, version: number): Promise<MoveResult> {
  const body = new FormData();
  body.set('id', id);
  body.set('status', status);
  body.set('version', String(version));
  try {
    const response = await fetch('?/move', {
      method: 'POST',
      body,
      headers: { 'x-sveltekit-action': 'true' },
    });
    const result = deserialize(await response.text());
    if (result.type === 'success') return { kind: 'moved', version: Number(result.data?.version) };
    const message =
      result.type === 'failure' ? String(result.data?.message) : 'The move was not saved.';
    return result.type === 'failure' && result.status === 409
      ? { kind: 'conflict', message }
      : { kind: 'failed', message };
  } catch {
    return { kind: 'failed', message: 'Tail could not be reached. Check your connection.' };
  }
}

async function move(id: string, status: IssueStatus, refocus = false) {
  const previous = cards.find((c) => c.id === id);
  if (!canMove || !previous || previous.status === status || pending.has(id)) return;
  cards = [...moveCard(cards, id, status)];
  counts = shiftCount(counts, previous.status, status);
  pending = new Set([...pending, id]);
  announcement = `${previous.key} moved to ${STATUS_LABELS[status]}.`;
  if (refocus) {
    await tick();
    document.querySelector<HTMLElement>(`[data-card="${id}"]`)?.focus();
  }
  const result = await send(id, status, previous.version);
  cards = [...settleMove(cards, previous, result)];
  if (result.kind !== 'moved') counts = shiftCount(counts, status, previous.status);
  pending = new Set([...pending].filter((p) => p !== id));
  if (result.kind === 'conflict') {
    announcement = `${previous.key} went back to ${STATUS_LABELS[previous.status]}. ${result.message}`;
    toast.warning(`${previous.key} was not moved`, {
      description: `${result.message} The board now shows the latest version.`,
    });
    await invalidateAll();
  } else if (result.kind === 'failed') {
    announcement = `${previous.key} went back to ${STATUS_LABELS[previous.status]}.`;
    toast.error(`Couldn't move ${previous.key}`, { description: result.message });
  }
}

async function more(status: IssueStatus) {
  const cursor = cursors[status];
  if (cursor == null || loadingColumns.has(status)) return;
  const from = data;
  loadingColumns = new Set([...loadingColumns, status]);
  const result = await fetchMore<Issue>(columnSearch(from.filters, status), cursor);
  loadingColumns = new Set([...loadingColumns].filter((s) => s !== status));
  if (from !== data) return;
  if (result.kind === 'failed') {
    toast.error(`Couldn't load more ${STATUS_LABELS[status]} issues`, {
      description: result.message,
    });
    return;
  }
  cards = appendPage(cards, result.issues);
  cursors = { ...cursors, [status]: result.cursor };
  const counts = loaded?.counts ?? {};
  loaded = {
    base: from,
    counts: { ...counts, [status]: (counts[status] ?? 0) + result.issues.length },
  };
}

function onCardKey(event: KeyboardEvent, id: string, status: IssueStatus) {
  if (!event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
  event.preventDefault();
  const next = neighbourStatus(status, event.key === 'ArrowLeft' ? -1 : 1);
  if (next && statuses.includes(next)) void move(id, next, true);
}
</script>

<svelte:head><title>Board · {data.project.name} · Tail</title></svelte:head>

<FilterBar filters={data.filters} members={data.members} labels={data.labels} showState={false} />

{#if canMove}
  <p class="mb-3 text-foreground-muted">
    Drag a card to another column, or focus a card and press <kbd>Shift</kbd> <kbd>←</kbd> / <kbd>→</kbd>.
  </p>
{/if}
<p class="sr-only" aria-live="polite">{announcement}</p>

<div class="-mx-4 overflow-x-auto px-4 pb-4 md:-mx-8 md:px-8">
  <ol class="flex min-w-max gap-3" aria-label="Board">
    {#each statuses as status (status)}
      <li
        aria-labelledby="column-{status}"
        class="flex w-72 shrink-0 flex-col rounded-[var(--radius-lg)] bg-secondary/50 p-2 transition-colors duration-[var(--motion-duration-hover)] {over === status && dragging
          ? 'bg-[var(--color-drop-target)]'
          : ''}"
        ondragover={(e) => {
          if (!dragging) return;
          e.preventDefault();
          over = status;
        }}
        ondragleave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) over = null;
        }}
        ondrop={(e) => {
          e.preventDefault();
          const id = e.dataTransfer?.getData('text/plain') || dragging;
          over = null;
          dragging = null;
          if (id) void move(id, status);
        }}
      >
        <h2 id="column-{status}" class="flex items-center gap-2 px-2 py-1.5 font-medium">
          <StatusIcon {status} />
          {STATUS_LABELS[status]}
          <span class="text-foreground-muted tabular-nums">{counts[status]}</span>
        </h2>
        <ul class="flex min-h-16 flex-col gap-2">
          {#each columns[status] as card (card.id)}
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
                  e.dataTransfer?.setData('text/plain', card.id);
                  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                }}
                ondragend={() => {
                  dragging = null;
                  over = null;
                }}
                onkeydown={(e) => onCardKey(e, card.id, card.status)}
                onmove={(next) => move(card.id, next, true)}
              />
            </li>
          {/each}
        </ul>
        {#if cursors[status] != null}
          <Button
            class="mt-2 w-full"
            variant="ghost"
            size="sm"
            loading={loadingColumns.has(status)}
            aria-label="Load more {STATUS_LABELS[status]} issues"
            onclick={() => more(status)}
          >
            Load more
          </Button>
        {/if}
      </li>
    {/each}
  </ol>
</div>
