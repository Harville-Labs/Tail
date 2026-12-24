<script lang="ts">
import { Badge, Button, Checkbox } from "@sivir-ui/svelte";
import type { TemplateSource } from "@tail/server";
import { enhance } from "$app/forms";
import FormCheckbox from "./FormCheckbox.svelte";
import Notice from "./Notice.svelte";

let { source }: { source: TemplateSource } = $props();

const PROVIDERS = { github: "GitHub", gitlab: "GitLab" } as const;
const FOLDERS = { github: ".github/ISSUE_TEMPLATE", gitlab: ".gitlab/issue_templates" } as const;

let chosen = $state<string[]>([]);
let createLabels = $state(false);
let importing = $state(false);
$effect.pre(() => {
  chosen = source.templates.filter((t) => !t.exists).map((t) => t.path);
});
const hasForms = $derived(source.templates.some((t) => t.kind === "form"));
const missing = $derived([
  ...new Set(
    source.templates.filter((t) => chosen.includes(t.path)).flatMap((t) => t.missingLabels),
  ),
]);
const headingId = $props.id();
</script>

<section aria-labelledby={headingId} class="flex flex-col gap-3">
  <h3 id={headingId} class="font-medium">{source.repo} on {PROVIDERS[source.provider]}</h3>
  {#if source.error}
    <Notice variant="error" message={source.error} />
  {:else if source.templates.length === 0 && source.problems.length === 0}
    <p class="text-foreground-muted">No templates in {FOLDERS[source.provider]}.</p>
  {:else}
    {#if hasForms}
      <p class="text-foreground-muted">
        Issue forms become Markdown: each field turns into a heading with its description, and
        choices and checkboxes become lists. Tail has no form fields, so required fields and
        validation are not kept.
      </p>
    {/if}
    <form
      method="POST"
      class="flex flex-col gap-3"
      use:enhance={() => {
        importing = true;
        return async ({ update }) => {
          importing = false;
          await update({ reset: false });
        };
      }}
    >
      <input type="hidden" name="integrationId" value={source.integrationId} />
      <fieldset class="flex flex-col gap-3">
        <legend class="sr-only">Templates in {source.repo}</legend>
        {#each source.templates as template (template.path)}
          <div class="flex flex-col gap-1">
            <Checkbox
              label={template.name}
              description={template.exists
                ? "Already in this project."
                : template.description || undefined}
              disabled={template.exists}
              checked={chosen.includes(template.path)}
              onCheckedChange={(on) => {
                chosen = on
                  ? [...chosen, template.path]
                  : chosen.filter((p) => p !== template.path);
              }}
            />
            <div class="ml-6 flex flex-wrap items-center gap-2 text-foreground-muted">
              <Badge variant="secondary">
                {template.kind === "form" ? "Issue form" : "Markdown"}
              </Badge>
              <code class="text-xs">{template.path}</code>
              {#if template.labels.length}
                <span>Labels: {template.labels.join(", ")}</span>
              {/if}
            </div>
          </div>
        {/each}
        {#each chosen as path (path)}<input type="hidden" name="paths" value={path} />{/each}
      </fieldset>
      {#each source.problems as problem (problem.path)}
        <Notice variant="warning" message="Couldn't read {problem.path}: {problem.message}" />
      {/each}
      {#if missing.length}
        <FormCheckbox
          label="Create the labels this project doesn't have: {missing.join(', ')}"
          name="createMissingLabels"
          bind:checked={createLabels}
        />
      {/if}
      <div>
        <Button type="submit" loading={importing} disabled={chosen.length === 0}>
          Import {chosen.length} {chosen.length === 1 ? "template" : "templates"}
        </Button>
      </div>
    </form>
  {/if}
</section>
