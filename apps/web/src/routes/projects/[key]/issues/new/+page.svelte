<script lang="ts">
import { Button, Input, Textarea } from '@sivir-ui/svelte';
import AttachmentDropzone from '#lib/components/AttachmentDropzone.svelte';
import FormError from '#lib/components/FormError.svelte';
import RepositoryPicker from '#lib/components/RepositoryPicker.svelte';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>New issue · {data.project.name} · Tail</title></svelte:head>

<h1 class="mb-4 text-title font-semibold">New issue</h1>
<form method="POST" class="flex max-w-2xl flex-col gap-4">
  <FormError message={form?.message} />
  <Input label="Title" name="title" required maxlength={256} value={form?.values.title ?? ''} />
  <AttachmentDropzone projectKey={data.project.key}>
  <Textarea
    label="Description"
    name="body"
    rows={8}
    autoresize
    description="Markdown is supported."
    value={form?.values.body ?? ''}
  />
  </AttachmentDropzone>
  <RepositoryPicker repositories={data.repositories} />
  <div><Button type="submit">Create issue</Button></div>
</form>
