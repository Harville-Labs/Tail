<script lang="ts">
import MoreHorizontal from "@lucide/svelte/icons/ellipsis";
import { DropdownMenu } from "@sivir-ui/svelte";
import type { IssuePriority, ProjectStatus, StatusCategory } from "@tail/domain";
import { MENU_SCROLL } from "#lib/menu-class.ts";
import HierarchyBadges from "./HierarchyBadges.svelte";
import IssuePlanning from "./IssuePlanning.svelte";
import LabelChips from "./LabelChips.svelte";
import PriorityIcon from "./PriorityIcon.svelte";

let {
  issue,
  href,
  statuses,
  movable,
  busy,
  dragging,
  ondragstart,
  ondragend,
  onkeydown,
  onmove,
  cycles = [],
  oncycle,
}: {
  issue: {
    id: string;
    key: string;
    title: string;
    status: { id: string; category: StatusCategory };
    priority: IssuePriority;
    assignee: { name: string } | null;
    labels: { id: string; name: string; color: string }[];
    milestone: { title: string } | null;
    dueDate: string | null;
    estimate: number | null;
    parent: { key: string; title: string } | null;
    subIssues: { closed: number; total: number };
    blocked: boolean;
    cycle: { id: string; number: number } | null;
  };
  href: string;
  statuses: readonly ProjectStatus[];
  movable: boolean;
  busy: boolean;
  dragging: boolean;
  ondragstart: (event: DragEvent) => void;
  ondragend: () => void;
  onkeydown: (event: KeyboardEvent) => void;
  onmove: (status: ProjectStatus) => void;
  /** The cycles a card can move to; empty hides Move to cycle. */
  cycles?: readonly { id: string; label: string }[];
  oncycle?: (cycleId: string | null) => void;
} = $props();
</script>

<article
  draggable={movable && !busy}
  {ondragstart}
  {ondragend}
  aria-busy={busy}
  class="group relative rounded-[var(--radius-md)] bg-card p-3 shadow-[var(--elevation-1),inset_0_0_0_var(--border-size)_var(--color-border)] transition-[opacity,transform] duration-[var(--motion-duration-panel)] {movable
    ? 'cursor-grab active:cursor-grabbing'
    : ''} {dragging ? 'opacity-40' : ''} {busy ? 'opacity-70' : ''}"
>
  <div class="mb-1.5 flex items-center gap-2 pr-7 text-xs text-foreground-muted">
    <PriorityIcon priority={issue.priority} />
    <span>{issue.key}</span>
    <HierarchyBadges {issue} />
    {#if issue.assignee}
      <span class="ml-auto truncate" title="Assigned to {issue.assignee.name}">
        {issue.assignee.name}
      </span>
    {/if}
  </div>
  <a
    {href}
    data-card={issue.id}
    {onkeydown}
    aria-keyshortcuts={movable ? "Shift+ArrowLeft Shift+ArrowRight" : undefined}
    class="block rounded-sm pr-6 leading-snug [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-['']"
  >
    {issue.title}
  </a>
  {#if issue.milestone || issue.cycle || issue.dueDate || issue.estimate !== null}
    <div class="mt-2 flex"><IssuePlanning {issue} /></div>
  {/if}
  {#if issue.labels.length}
    <div class="mt-2 flex flex-wrap gap-1">
      <LabelChips labels={issue.labels} max={2} />
    </div>
  {/if}
  {#if movable}
    <div class="absolute top-1.5 right-1.5 z-10">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          variant="ghost"
          size="icon"
          aria-label="Move {issue.key}"
          class="size-7"
        >
          <MoreHorizontal size={14} aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content class={MENU_SCROLL}>
          <DropdownMenu.Label>Move to</DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={issue.status.id}
            onValueChange={(v) => {
              const next = statuses.find((s) => s.id === v);
              if (next) onmove(next);
            }}
          >
            {#each statuses as status (status.id)}
              <DropdownMenu.RadioItem class="justify-start" value={status.id}>
                {status.name}
              </DropdownMenu.RadioItem>
            {/each}
          </DropdownMenu.RadioGroup>
          {#if cycles.length && oncycle}
            <DropdownMenu.Separator />
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger>Move to cycle</DropdownMenu.SubTrigger>
              <DropdownMenu.SubContent class={MENU_SCROLL}>
                <DropdownMenu.RadioGroup
                  value={issue.cycle?.id ?? ""}
                  onValueChange={(v) => {
                    if (v !== (issue.cycle?.id ?? "")) oncycle(v || null);
                  }}
                >
                  <DropdownMenu.RadioItem class="justify-start" value="">
                    No cycle
                  </DropdownMenu.RadioItem>
                  {#each cycles as cycle (cycle.id)}
                    <DropdownMenu.RadioItem class="justify-start" value={cycle.id}>
                      {cycle.label}
                    </DropdownMenu.RadioItem>
                  {/each}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.SubContent>
            </DropdownMenu.Sub>
          {/if}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  {/if}
</article>
