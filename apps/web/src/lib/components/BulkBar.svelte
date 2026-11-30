<script lang="ts">
import ChevronDown from '@lucide/svelte/icons/chevron-down';
import X from '@lucide/svelte/icons/x';
import { AlertDialog, Button, DropdownMenu } from '@sivir-ui/svelte';
import { type BulkChanges, cycleLabel, type ProjectStatus } from '@tail/domain';
import type { ComponentProps } from 'svelte';
import { PRIORITY_OPTIONS, statusOptions, TYPE_OPTIONS } from '#lib/issues.ts';
import BulkMenu from './BulkMenu.svelte';
import BulkValue from './BulkValue.svelte';
import DeletePlanList from './DeletePlanList.svelte';
import IssuePicker from './IssuePicker.svelte';

let {
  count,
  statuses,
  members,
  labels,
  milestones,
  cycles,
  parentCandidates,
  canDelete,
  loadDeletePlan,
  onapply,
  ondelete,
  onclear,
}: {
  count: number;
  statuses: readonly ProjectStatus[];
  members: readonly { userId: string; name: string }[];
  labels: readonly { id: string; name: string }[];
  milestones: readonly { id: string; title: string }[];
  /** Cycles an issue can join, current and upcoming; empty hides Cycle, as when cycles are off. */
  cycles: readonly { id: string; number: number; name: string }[];
  /** The candidates route the parent picker searches, or null to leave it out. */
  parentCandidates: string | null;
  canDelete: boolean;
  /** What deleting the selection does to its synced copies; null when that couldn't be read. */
  loadDeletePlan: () => Promise<Plan | null>;
  onapply: (changes: BulkChanges) => void;
  ondelete: () => void;
  onclear: () => void;
} = $props();

const labelOptions = $derived(labels.map((l) => ({ value: l.id, label: l.name })));
const assignees = $derived([
  { value: 'none', label: 'Unassigned' },
  ...members.map((m) => ({ value: m.userId, label: m.name })),
]);
const milestoneOptions = $derived([
  { value: 'none', label: 'No milestone' },
  ...milestones.map((m) => ({ value: m.id, label: m.title })),
]);
const cycleOptions = $derived([
  { value: 'none', label: 'No cycle' },
  ...cycles.map((c) => ({ value: c.id, label: cycleLabel(c) })),
]);
type Plan = NonNullable<ComponentProps<typeof DeletePlanList>['plan']>;
let confirming = $state(false);
let plan = $state<Plan | null>(null);
let planFailed = $state(false);

async function confirmDelete() {
  confirming = true;
  plan = null;
  planFailed = false;
  const loaded = await loadDeletePlan();
  if (loaded) plan = loaded;
  else planFailed = true;
}
let picking = $state(false);
const issues = $derived(count === 1 ? '1 issue' : `${count} issues`);
</script>

<div
  role="toolbar"
  aria-label="Bulk actions"
  class="fixed inset-x-0 bottom-4 z-40 mx-auto flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center gap-0.5 rounded-[var(--radius-lg)] bg-card px-3 py-2 shadow-[var(--elevation-3),inset_0_0_0_var(--border-size)_var(--color-border)]"
>
  <p class="mr-2 font-medium tabular-nums" aria-live="polite">{count} selected</p>
  <BulkMenu label="Status" options={statusOptions(statuses)} onpick={(status) => onapply({ status })} />
  <BulkMenu
    label="Priority"
    options={PRIORITY_OPTIONS}
    onpick={(v) => onapply({ priority: v as BulkChanges['priority'] })}
  />
  <BulkMenu label="Type" options={TYPE_OPTIONS} onpick={(v) => onapply({ type: v as BulkChanges['type'] })} />
  <BulkMenu
    label="Assignee"
    options={assignees}
    onpick={(v) => onapply({ assigneeId: v === 'none' ? null : (v as BulkChanges['assigneeId']) })}
  />
  <DropdownMenu.Root>
    <DropdownMenu.Trigger variant="ghost" size="sm" class="gap-1">
      Labels
      <ChevronDown size={14} aria-hidden="true" />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content>
      {#each [{ heading: 'Add', add: true }, { heading: 'Remove', add: false }] as group (group.heading)}
        <DropdownMenu.Label>{group.heading}</DropdownMenu.Label>
        {#each labelOptions as option (option.value)}
          <DropdownMenu.Item
            aria-label="{group.heading} {option.label}"
            callback={() => onapply(group.add ? { addLabels: [option.value] } : { removeLabels: [option.value] })}
          >
            {option.label}
          </DropdownMenu.Item>
        {:else}
          <DropdownMenu.Label>No labels in this project yet</DropdownMenu.Label>
        {/each}
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
  <BulkMenu
    label="Milestone"
    options={milestoneOptions}
    onpick={(v) => onapply({ milestone: v === 'none' ? null : v })}
  />
  {#if cycles.length}
    <BulkMenu label="Cycle" options={cycleOptions} onpick={(v) => onapply({ cycle: v === 'none' ? null : v })} />
  {/if}
  <BulkValue label="Due date" type="date" clearLabel="Remove due date" onset={(v) => onapply({ dueDate: v })} />
  <BulkValue
    label="Estimate"
    type="number"
    clearLabel="Remove estimate"
    onset={(v) => onapply({ estimate: v === null ? null : Number(v) })}
  />
  {#if parentCandidates}
    <IssuePicker
      url={parentCandidates}
      placeholder="Parent"
      triggerClass="w-28"
      bind:open={picking}
      onpick={(issue) => onapply({ parentId: issue.id as BulkChanges['parentId'] })}
    />
  {/if}
  {#if canDelete}
    <Button variant="ghost" size="sm" class="text-[var(--color-error)]" onclick={confirmDelete}>
      Delete
    </Button>
  {/if}
  <Button variant="ghost" size="icon" aria-label="Clear selection" onclick={onclear}>
    <X size={14} aria-hidden="true" />
  </Button>
</div>

<AlertDialog.Root error bind:open={confirming}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>Delete {issues}?</AlertDialog.Title>
      <AlertDialog.Description>
        This deletes {issues} with their comments and attachments. It can’t be undone.
      </AlertDialog.Description>
    </AlertDialog.Header>
    {#if planFailed}
      <p class="text-foreground-muted">
        Tail couldn’t check for synced copies. Any copies on GitHub and GitLab are deleted too, or
        closed with a comment where the provider refuses.
      </p>
    {:else}
      <DeletePlanList {plan} withKeys={count > 1} />
    {/if}
    <AlertDialog.Footer>
      <AlertDialog.Exit variant="ghost">Keep them</AlertDialog.Exit>
      <AlertDialog.Confirm
        onclick={() => {
          confirming = false;
          ondelete();
        }}
      >
        Delete {issues}
      </AlertDialog.Confirm>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
