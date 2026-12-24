<script lang="ts">
import { Button, ReorderList, toast } from "@sivir-ui/svelte";
import type { IssueTemplate } from "@tail/domain";
import ConfirmAction from "#lib/components/ConfirmAction.svelte";
import FormError from "#lib/components/FormError.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import TemplateEditor from "#lib/components/TemplateEditor.svelte";
import { importLabel } from "#lib/template-import.ts";
import { toastFailure } from "#lib/toast-failure.ts";
import { deserialize, enhance } from "$app/forms";
import { invalidateAll } from "$app/navigation";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
let editing = $state<string | null>(null);
let reordering = $state(false);
let active = $state<IssueTemplate[]>([]);
$effect.pre(() => {
  active = data.templates.filter((t) => !t.archived);
});
const archived = $derived(data.templates.filter((t) => t.archived));
const importing = $derived(importLabel(data.providers));
const editingTemplate = $derived(data.templates.find((t) => t.id === editing) ?? null);

async function commit(items: IssueTemplate[]) {
  const body = new FormData();
  for (const item of items) body.append("ids", item.id);
  const response = await fetch("?/reorder", {
    method: "POST",
    body,
    headers: { "x-sveltekit-action": "true" },
  });
  const result = deserialize(await response.text());
  if (result.type !== "success") {
    toast.error("Couldn't move the template", {
      description: result.type === "failure" ? String(result.data?.message) : "Try again.",
    });
  }
  await invalidateAll();
}
</script>

<svelte:head><title>Templates · {data.project.name} · Tail</title></svelte:head>

<SettingsSection
  title="Issue templates"
  description="A template fills a new issue's title prefix, description, type, priority, labels, and status. People choose one when they open an issue and can change any field before creating it."
>
  <FormError message={form?.message} />
  <div class="flex flex-wrap gap-2">
    <Button onclick={() => (editing = "new")} disabled={editing === "new"}>Add template</Button>
    {#if active.length > 1}
      <Button variant="ghost" onclick={() => (reordering = !reordering)} aria-pressed={reordering}>
        {reordering ? "Done reordering" : "Reorder"}
      </Button>
    {/if}
    {#if importing}
      <Button variant="secondary" href="/projects/{data.project.key}/settings/templates/import">
        {importing}
      </Button>
    {/if}
  </div>

  {#if editing === "new"}
    <TemplateEditor
      template={null}
      labels={data.labels}
      statuses={data.statuses}
      ondone={() => (editing = null)}
    />
  {/if}

  {#if active.length === 0 && editing !== "new"}
    <p class="text-foreground-muted">
      No templates yet. Add one for the issues people open most, such as a bug report or a feature
      request.
    </p>
  {:else if active.length > 0}
    {#if reordering}
      <ReorderList
        items={active}
        getId={(t) => t.id}
        getLabel={(t) => t.name}
        label="Templates"
        onCommit={commit}
      >
        {#snippet children(template)}<span class="font-medium">{template.name}</span>{/snippet}
      </ReorderList>
    {:else}
      <ul
        class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
      >
        {#each active as template (template.id)}
          <li class="flex flex-wrap items-center gap-3 px-4 py-2.5">
            <div class="min-w-0 flex-1">
              <p class="font-medium">{template.name}</p>
              {#if template.description}<p class="truncate text-foreground-muted">
                  {template.description}
                </p>{/if}
            </div>
            <Button size="sm" variant="ghost" onclick={() => (editing = template.id)}>Edit</Button>
            <form
              method="POST"
              action="?/archive"
              use:enhance={() =>
                async ({ result, update }) => {
                  toastFailure(result, "Couldn't archive the template");
                  await update();
                }}
            >
              <input type="hidden" name="id" value={template.id} />
              <input type="hidden" name="archived" value="true" />
              <Button type="submit" size="sm" variant="ghost">Archive</Button>
            </form>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  {#if editingTemplate}
    {#key editingTemplate.id}
      <TemplateEditor
        template={editingTemplate}
        labels={data.labels}
        statuses={data.statuses}
        ondone={() => (editing = null)}
      />
    {/key}
  {/if}
</SettingsSection>

{#if archived.length > 0}
  <SettingsSection
    title="Archived"
    description="Archived templates aren't offered for new issues. Issues made from them keep their fields."
  >
    <ul
      class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
    >
      {#each archived as template (template.id)}
        <li class="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <span class="min-w-0 flex-1 truncate">{template.name}</span>
          <form
            method="POST"
            action="?/archive"
            use:enhance={() =>
              async ({ result, update }) => {
                toastFailure(result, "Couldn't restore the template");
                await update();
              }}
          >
            <input type="hidden" name="id" value={template.id} />
            <input type="hidden" name="archived" value="false" />
            <Button type="submit" size="sm" variant="ghost">Restore</Button>
          </form>
          <ConfirmAction
            action="?/remove"
            trigger="Delete"
            title="Delete {template.name}?"
            description="Issues made from it keep their fields. This can't be undone."
            confirm="Delete template"
          >
            {#snippet fields()}<input type="hidden" name="id" value={template.id} />{/snippet}
          </ConfirmAction>
        </li>
      {/each}
    </ul>
  </SettingsSection>
{/if}
