<script lang="ts">
import Calendar from '@lucide/svelte/icons/calendar';
import { onMount } from 'svelte';
import { dueBadge, localToday } from '#lib/planning.ts';

let { dueDate, closed }: { dueDate: string; closed: boolean } = $props();

let today = $state(localToday());
onMount(() => {
  today = localToday();
});
const badge = $derived(dueBadge(dueDate, closed, today));
const TONES = { overdue: 'text-error font-medium', soon: 'text-warning font-medium' };
</script>

<span
  class="inline-flex items-center gap-1 whitespace-nowrap tabular-nums {badge.state
    ? TONES[badge.state]
    : 'text-foreground-muted'}"
  title={badge.state === 'overdue' ? 'Past its due date' : 'Due date'}
  data-due={badge.state ?? 'later'}
>
  <Calendar size={12} aria-hidden="true" />
  {badge.text}
</span>
