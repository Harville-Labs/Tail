<script lang="ts">
import { Button, Input, Modal, Textarea } from '@sivir-ui/svelte';
import type { RepositoryView } from '@tail/server';
import { enhance } from '$app/forms';
import AttachmentDropzone from './AttachmentDropzone.svelte';
import FormError from './FormError.svelte';
import FormSelect from './FormSelect.svelte';
import RepositoryPicker from './RepositoryPicker.svelte';

let {
  open = $bindable(false),
  projects,
  defaultKey,
}: {
  open: boolean;
  projects: { key: string; name: string }[];
  defaultKey: string | null;
} = $props();

let key = $state('');
let message = $state<string | undefined>();
let submitting = $state(false);
let repositories = $state<{ key: string; list: RepositoryView[] } | null>(null);

$effect(() => {
  if (open) {
    key = projects.some((p) => p.key === defaultKey)
      ? (defaultKey ?? '')
      : (projects[0]?.key ?? '');
    message = undefined;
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
    .catch(() => {});
  return () => controller.abort();
});

const shown = $derived(repositories?.key === key ? repositories.list : []);

const id = $props.id();
const options = $derived(projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` })));
</script>

<Modal.Root bind:open orientation="vertical">
  <Modal.Content size="lg">
    <form
      method="POST"
      action="/projects/{key}/issues/new"
      id="new-issue-{id}"
      class="flex flex-col"
      use:enhance={() => {
        submitting = true;
        return async ({ result, update }) => {
          submitting = false;
          if (result.type === 'failure') {
            message = String(result.data?.message ?? 'The issue was not created.');
            return;
          }
          if (result.type === 'redirect') open = false;
          await update();
        };
      }}
    >
      <Modal.Header>
        <Modal.Title>New issue</Modal.Title>
      </Modal.Header>
      <Modal.Body class="flex flex-col gap-4">
        <FormError {message} />
        {#if projects.length > 1}
          <FormSelect label="Project" name="project" {options} bind:value={key} />
        {/if}
        <Input label="Title" name="title" required maxlength={256} autocomplete="off" autofocus />
        <AttachmentDropzone projectKey={key}>
          <Textarea label="Description" name="body" rows={6} description="Markdown is supported." />
        </AttachmentDropzone>
        <RepositoryPicker repositories={shown} />
      </Modal.Body>
      <Modal.Footer class="justify-end">
        <Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
        <Button type="submit" form="new-issue-{id}" loading={submitting}>Create issue</Button>
      </Modal.Footer>
    </form>
  </Modal.Content>
</Modal.Root>
