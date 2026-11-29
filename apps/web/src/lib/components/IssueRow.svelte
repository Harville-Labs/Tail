<script lang="ts">
import type { IssuePriority, StatusCategory } from '@tail/domain';
import { formatDate } from '#lib/issues.ts';
import HierarchyBadges from './HierarchyBadges.svelte';
import IssuePlanning from './IssuePlanning.svelte';
import LabelChip from './LabelChip.svelte';
import PriorityIcon from './PriorityIcon.svelte';
import StatusIcon from './StatusIcon.svelte';

let {
  issue,
  href,
  showMilestone = true,
  showCycle = true,
}: {
  issue: {
    key: string;
    title: string;
    status: { name: string; category: StatusCategory; color: string };
    priority: IssuePriority;
    assignee: { name: string } | null;
    labels: { id: string; name: string; color: string }[];
    createdAt: Date;
    milestone: { title: string } | null;
    dueDate: string | null;
    estimate: number | null;
    parent: { key: string; title: string } | null;
    subIssues: { closed: number; total: number };
    blocked: boolean;
    cycle?: { number: number } | null;
  };
  href: string;
  showMilestone?: boolean;
  showCycle?: boolean;
} = $props();
</script>

<a
  {href}
  class="flex min-h-11 items-center gap-3 px-4 py-2.5 transition-colors duration-[var(--motion-duration-hover)] hover:bg-secondary/60"
>
  <PriorityIcon priority={issue.priority} />
  <span class="hidden min-w-20 shrink-0 whitespace-nowrap text-foreground-muted tabular-nums sm:inline">{issue.key}</span>
  <StatusIcon status={issue.status} />
  <span class="min-w-0 flex-1 truncate" title={issue.title}>
    <span class="text-foreground-muted sm:hidden">{issue.key}</span>
    {issue.title}
  </span>
  <span class="hidden shrink-0 sm:flex"><IssuePlanning {issue} {showMilestone} {showCycle} /></span>
  <span class="flex shrink-0 items-center gap-2 text-[length:var(--font-size-meta)] text-foreground-muted">
    <HierarchyBadges {issue} />
  </span>
  <span class="hidden shrink-0 gap-1 md:flex">
    {#each issue.labels.slice(0, 3) as label (label.id)}<LabelChip name={label.name} color={label.color} />{/each}
  </span>
  {#if issue.assignee}
    <span
      class="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-[length:var(--font-size-meta)] font-medium"
      title="Assigned to {issue.assignee.name}"
    >
      {issue.assignee.name.slice(0, 1).toUpperCase()}
      <span class="sr-only">Assigned to {issue.assignee.name}</span>
    </span>
  {/if}
  <span class="hidden shrink-0 text-right whitespace-nowrap text-foreground-muted tabular-nums lg:inline">{formatDate(issue.createdAt)}</span>
</a>
