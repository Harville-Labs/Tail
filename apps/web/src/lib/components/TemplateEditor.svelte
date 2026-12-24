<script lang="ts">
import { Button, Input, Markdown, Textarea } from "@sivir-ui/svelte";
import type { IssueTemplate, ProjectStatus } from "@tail/domain";
import { PRIORITY_OPTIONS, statusOptions, TYPE_OPTIONS } from "#lib/issues.ts";
import { toastFailure } from "#lib/toast-failure.ts";
import { enhance } from "$app/forms";
import FormSelect from "./FormSelect.svelte";
import LabelChecklist from "./LabelChecklist.svelte";

let {
  template,
  labels,
  statuses,
  ondone,
}: {
  template: IssueTemplate | null;
  labels: readonly { id: string; name: string }[];
  statuses: readonly ProjectStatus[];
  ondone: () => void;
} = $props();

const unset = { value: "", label: "Project default" };
let body = $state("");
let type = $state("");
let priority = $state("");
let status = $state("");
let chosen = $state<string[]>([]);
let saving = $state(false);
$effect.pre(() => {
  body = template?.body ?? "";
  type = template?.type ?? "";
  priority = template?.priority ?? "";
  status = template?.statusId ?? "";
  chosen = [...(template?.labelIds ?? [])];
});
</script>

<form
  method="POST"
  action={template ? "?/update" : "?/create"}
  aria-label={template ? `Edit ${template.name}` : "New template"}
  class="flex flex-col gap-4 rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
  use:enhance={() => {
    saving = true;
    return async ({ result, update }) => {
      saving = false;
      if (!toastFailure(result, "Couldn't save the template")) ondone();
      await update({ reset: false });
    };
  }}
>
  {#if template}<input type="hidden" name="id" value={template.id} />{/if}
  <div class="grid gap-4 sm:grid-cols-2">
    <Input
      label="Name"
      name="name"
      required
      maxlength={80}
      value={template?.name ?? ""}
      placeholder="Bug report"
      autocomplete="off"
    />
    <Input
      label="Title prefix"
      name="titlePrefix"
      maxlength={40}
      value={template?.titlePrefix ?? ""}
      placeholder="[Bug] "
      description="Starts the title of each new issue."
      autocomplete="off"
    />
  </div>
  <Input
    label="Description"
    name="description"
    maxlength={200}
    value={template?.description ?? ""}
    placeholder="Something isn't working as expected"
    description="Shown when choosing a template."
    autocomplete="off"
  />
  <div class="grid gap-4 md:grid-cols-2">
    <Textarea
      label="Body"
      name="body"
      rows={10}
      autoresize
      bind:value={body}
      description="Markdown is supported."
    />
    <section aria-label="Preview" class="flex min-w-0 flex-col gap-1">
      <span
        class="[font-size:var(--font-size-label)] [font-weight:var(--font-weight-label)] [letter-spacing:var(--tracking-label)]"
      >
        Preview
      </span>
      <div
        class="min-h-40 flex-1 rounded-[var(--radius-md)] p-3 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
      >
        {#if body.trim()}
          <Markdown content={body} />
        {:else}
          <p class="text-foreground-muted">The body shows here as you type.</p>
        {/if}
      </div>
    </section>
  </div>
  <div class="grid gap-4 sm:grid-cols-3">
    <FormSelect label="Type" name="type" options={[unset, ...TYPE_OPTIONS]} bind:value={type} />
    <FormSelect
      label="Priority"
      name="priority"
      options={[unset, ...PRIORITY_OPTIONS]}
      bind:value={priority}
    />
    <FormSelect
      label="Status"
      name="status"
      options={[{ value: "", label: "Triage (default)" }, ...statusOptions(statuses)]}
      bind:value={status}
    />
  </div>
  <LabelChecklist legend="Labels" {labels} bind:chosen />
  <div class="flex gap-2">
    <Button type="submit" loading={saving}>{template ? "Save template" : "Add template"}</Button>
    <Button type="button" variant="ghost" onclick={ondone}>Cancel</Button>
  </div>
</form>
