<script lang="ts">
import { type IssueStatus, isClosed } from '@tail/domain';
import { STATUS_LABELS } from '#lib/issues.ts';

let { status, label = false }: { status: IssueStatus; label?: boolean } = $props();
const color = $derived(`var(--color-status-${status})`);
</script>

<span class="inline-flex shrink-0 items-center gap-1.5" title={STATUS_LABELS[status]}>
  <svg viewBox="0 0 14 14" class="size-3.5" aria-hidden="true">
    {#if status === 'triage'}
      <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} stroke-width="1.5" stroke-dasharray="2 2" />
    {:else if status === 'backlog'}
      <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} stroke-width="1.5" stroke-dasharray="1 2.4" />
    {:else if status === 'canceled'}
      <circle cx="7" cy="7" r="6" fill={color} />
      <path d="M4.8 4.8l4.4 4.4M9.2 4.8l-4.4 4.4" stroke="var(--color-card)" stroke-width="1.4" />
    {:else if isClosed(status)}
      <circle cx="7" cy="7" r="6" fill={color} />
      <path d="M4.3 7.2l1.8 1.8 3.6-3.8" fill="none" stroke="var(--color-card)" stroke-width="1.5" />
    {:else}
      <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} stroke-width="1.5" />
      {#if status === 'in_progress'}
        <path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill={color} />
      {:else if status === 'in_review'}
        <path d="M7 3.5a3.5 3.5 0 1 1-3.5 3.5H7z" fill={color} />
      {/if}
    {/if}
  </svg>
  {#if label}<span>{STATUS_LABELS[status]}</span>{:else}<span class="sr-only">{STATUS_LABELS[status]}</span>{/if}
</span>
