<script lang="ts">
import type { RelatedIssue } from "@tail/server";
import { issueHref } from "#lib/issues.ts";
import StatusIcon from "./StatusIcon.svelte";

let { issue }: { issue: Pick<RelatedIssue, "key" | "title" | "status"> } = $props();
</script>

<a
  href={issueHref(issue.key)}
  class="flex min-w-0 flex-1 items-center gap-2 py-1 hover:text-foreground-muted"
  title={issue.title}
>
  <StatusIcon status={issue.status} />
  <span class="shrink-0 text-foreground-muted tabular-nums">{issue.key}</span>
  <span class="truncate">{issue.title}</span>
</a>
