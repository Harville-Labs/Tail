<script lang="ts">
import { Checkbox } from "@sivir-ui/svelte";
import type { ComponentProps } from "svelte";
import IssueRow from "./IssueRow.svelte";

let {
  issue,
  href,
  selected,
  selecting,
  onselect,
}: {
  issue: ComponentProps<typeof IssueRow>["issue"] & { id: string };
  href: string;
  selected: boolean;
  /** Whether any row is selected, which keeps every checkbox in view. */
  selecting: boolean;
  onselect: (event: MouseEvent | KeyboardEvent) => void;
} = $props();
</script>

<li class="group flex items-center" data-issue-id={issue.id}>
  <Checkbox
    label="Select {issue.key}"
    checked={selected}
    class="shrink-0 items-center self-stretch pl-4 [&_[role=presentation]]:sr-only {selecting ||
    selected
      ? ''
      : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}"
    onclick={(event: MouseEvent) => {
      event.preventDefault();
      onselect(event);
    }}
  />
  <div class="min-w-0 flex-1"><IssueRow {issue} {href} /></div>
</li>
