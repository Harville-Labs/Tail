<script lang="ts">
import { Button, Modal } from "@sivir-ui/svelte";
import type { IssueTemplate, ProjectStatus } from "@tail/domain";
import type { RepositoryView } from "@tail/server";
import { unlessAborted } from "#lib/abort.ts";
import { draftFor, templateById } from "#lib/new-issue.ts";
import { enhance } from "$app/forms";
import FormError from "./FormError.svelte";
import FormSelect from "./FormSelect.svelte";
import NewIssueFields from "./NewIssueFields.svelte";
import TemplateChoice from "./TemplateChoice.svelte";

let {
  open = $bindable(false),
  projects,
  defaultKey,
}: {
  open: boolean;
  projects: { key: string; name: string }[];
  defaultKey: string | null;
} = $props();

let key = $state("");
let message = $state<string | undefined>();
let submitting = $state(false);
let repositories = $state<{ key: string; list: RepositoryView[] } | null>(null);

type ProjectSetup = {
  templates: IssueTemplate[];
  labels: { id: string; name: string; color: string }[];
  statuses: ProjectStatus[];
  canTriage: boolean;
};
let setup = $state<{ key: string; value: ProjectSetup } | null>(null);
let template = $state<IssueTemplate | null>(null);
let choosing = $state(true);

$effect(() => {
  if (open) {
    key = projects.some((p) => p.key === defaultKey)
      ? (defaultKey ?? "")
      : (projects[0]?.key ?? "");
    message = undefined;
    template = null;
    choosing = true;
  }
});

$effect(() => {
  if (!open || !key) return;
  const wanted = key;
  const controller = new AbortController();
  fetch(`/projects/${wanted}/repositories`, { signal: controller.signal })
    .then((response) => (response.ok ? response.json() : { repositories: [] }))
    .then((body: { repositories: RepositoryView[] }) => {
      repositories = { key: wanted, list: body.repositories };
    })
    .catch(unlessAborted(controller.signal));
  return () => controller.abort();
});

$effect(() => {
  if (!open || !key) return;
  const wanted = key;
  const controller = new AbortController();
  fetch(`/projects/${wanted}/templates`, { signal: controller.signal })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: ProjectSetup | null) => {
      if (body) setup = { key: wanted, value: body };
    })
    .catch(unlessAborted(controller.signal));
  return () => controller.abort();
});

const shown = $derived(repositories?.key === key ? repositories.list : []);
const current = $derived(setup?.key === key ? setup.value : null);
const templates = $derived(current?.templates ?? []);
const chosen = $derived(templates.find((t) => t.id === template?.id) ?? null);
const draft = $derived(draftFor(chosen, current?.statuses ?? []));
const step = $derived<"loading" | "choose" | "write">(
  !current ? "loading" : templates.length > 0 && choosing ? "choose" : "write",
);

let templateId = $derived(chosen?.id ?? "");

function choose() {
  template = templateById(templates, templateId);
  choosing = false;
}

const id = $props.id();
const options = $derived(projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` })));
</script>

<Modal.Root bind:open orientation="horizontal">
  <Modal.Content size="lg" surfaceClass="overflow-hidden">
    <form
      method="POST"
      action="/projects/{key}/issues/new"
      id="new-issue-{id}"
      class="flex min-h-0 flex-1 flex-col gap-4"
      use:enhance={() => {
        submitting = true;
        return async ({ result, update }) => {
          submitting = false;
          if (result.type === "failure") {
            message = String(result.data?.message ?? "The issue was not created.");
            return;
          }
          if (result.type === "redirect") open = false;
          await update();
        };
      }}
    >
      <Modal.Header>
        <Modal.Title>New issue</Modal.Title>
      </Modal.Header>
      <Modal.Body class="-mx-5 min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain px-5 py-1">
        <FormError {message} />
        {#if projects.length > 1}
          <FormSelect label="Project" name="project" {options} bind:value={key} />
        {/if}
        {#if step === "choose"}
          <TemplateChoice {templates} bind:value={templateId} oncontinue={choose} />
        {:else if step === "write" && current}
          {#key `${key}:${draft.templateId}`}
            <NewIssueFields
              {draft}
              projectKey={key}
              labels={current.labels}
              statuses={current.statuses}
              canTriage={current.canTriage}
              repositories={shown}
              rows={5}
              autoresize={false}
              templateName={chosen?.name ?? null}
              onchangetemplate={templates.length > 0 ? () => (choosing = true) : undefined}
            />
          {/key}
        {/if}
      </Modal.Body>
      <Modal.Footer class="justify-end">
        <Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
        {#if step === "choose"}
          <Button type="button" onclick={choose}>Continue</Button>
        {:else if step === "write"}
          <Button type="submit" form="new-issue-{id}" loading={submitting}>Create issue</Button>
        {/if}
      </Modal.Footer>
    </form>
  </Modal.Content>
</Modal.Root>
