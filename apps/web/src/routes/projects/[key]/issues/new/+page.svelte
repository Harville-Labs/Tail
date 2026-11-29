<script lang="ts">
import { Button, Input, Textarea } from '@sivir-ui/svelte';
import FormError from '#lib/components/FormError.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>New issue · {data.project.name} · Tail</title></svelte:head>

<PageHeader title="New issue" subtitle={data.project.name} />

<form method="POST" class="flex max-w-2xl flex-col gap-4">
  <FormError message={form?.message} />
  <Input label="Title" name="title" required maxlength={256} value={form?.values.title ?? ''} />
  <Textarea
    label="Description"
    name="body"
    rows={8}
    description="Markdown is supported."
    value={form?.values.body ?? ''}
  />
  <div><Button type="submit">Create issue</Button></div>
</form>
