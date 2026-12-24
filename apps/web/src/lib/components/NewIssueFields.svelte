<script lang="ts">
import { Button, Input, Textarea } from "@sivir-ui/svelte";
import type { ProjectStatus } from "@tail/domain";
import type { RepositoryView } from "@tail/server";
import { PRIORITY_OPTIONS, statusOptions, TYPE_OPTIONS } from "#lib/issues.ts";
import type { IssueDraft } from "#lib/new-issue.ts";
import AttachmentDropzone from "./AttachmentDropzone.svelte";
import FormSelect from "./FormSelect.svelte";
import LabelChecklist from "./LabelChecklist.svelte";
import RepositoryPicker from "./RepositoryPicker.svelte";

let {
  draft,
  projectKey,
  labels,
  statuses,
  canTriage,
  repositories,
  templateName = null,
  onchangetemplate,
  rows = 8,
  autoresize = true,
}: {
  draft: IssueDraft;
  projectKey: string;
  labels: readonly { id: string; name: string; color?: string }[];
  statuses: readonly ProjectStatus[];
  canTriage: boolean;
  repositories: RepositoryView[];
  templateName?: string | null;
  onchangetemplate?: () => void;
  rows?: number;
  /** Grow the description with its text; the dialog sets it false so the field scrolls instead. */
  autoresize?: boolean;
} = $props();

let type = $state("");
let priority = $state("");
let status = $state("");
let chosen = $state<string[]>([]);
$effect.pre(() => {
  type = draft.type;
  priority = draft.priority;
  status = draft.statusId;
  chosen = [...draft.labelIds];
});

function focusTitle(node: HTMLElement) {
  const input = node.querySelector("input");
  if (!input) return;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
</script>

<input type="hidden" name="templateId" value={draft.templateId} />
{#if onchangetemplate}
  <p class="flex flex-wrap items-center gap-2 text-foreground-muted">
    {templateName ? `From the ${templateName} template.` : "Blank issue."}
    <Button type="button" variant="ghost" size="sm" onclick={onchangetemplate}>
      Change template
    </Button>
  </p>
{/if}
<div use:focusTitle class="contents">
  <Input
    label="Title"
    name="title"
    required
    maxlength={256}
    autocomplete="off"
    value={draft.title}
  />
</div>
<AttachmentDropzone {projectKey}>
  <Textarea
    label="Description"
    name="body"
    {rows}
    {autoresize}
    class="max-h-[40vh]"
    description="Markdown is supported."
    value={draft.body}
  />
</AttachmentDropzone>
{#if canTriage}
  <div class="grid grid-cols-2 gap-x-3 gap-y-4">
    <FormSelect label="Type" name="type" options={TYPE_OPTIONS} bind:value={type} />
    <FormSelect label="Priority" name="priority" options={PRIORITY_OPTIONS} bind:value={priority} />
    <div class="col-span-2">
      <FormSelect
        label="Status"
        name="status"
        options={statusOptions(statuses)}
        bind:value={status}
      />
    </div>
    <div class="col-span-2">
      <LabelChecklist legend="Labels" {labels} bind:chosen />
    </div>
  </div>
{/if}
<RepositoryPicker {repositories} />
