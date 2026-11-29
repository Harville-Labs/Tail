<script lang="ts">
import { Badge } from '@sivir-ui/svelte';
import { type IssueStatus, isClosed } from '@tail/domain';
import { STATUS_LABELS } from '#lib/issues.ts';

let { status }: { status: IssueStatus } = $props();
</script>

<Badge variant={isClosed(status) ? 'secondary' : status === 'triage' ? 'warning' : 'info'}>
  {STATUS_LABELS[status]}
</Badge>
