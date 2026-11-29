<script lang="ts">
import { Button, Input, Textarea } from '@sivir-ui/svelte';
import FormError from '#lib/components/FormError.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import type { ActionData } from './$types';

let { form }: { form: ActionData } = $props();
</script>

<svelte:head><title>New project · Tail</title></svelte:head>

<PageHeader title="New project" />

<form method="POST" class="flex max-w-lg flex-col gap-4">
  <FormError message={form?.message} />
  <Input label="Name" name="name" required value={form?.values.name ?? ''} />
  <Input
    label="Key"
    name="key"
    required
    pattern="[A-Za-z]{'{2,10}'}"
    description="2 to 10 letters. Issue keys start with it, like TAIL-12."
    value={form?.values.key ?? ''}
  />
  <Textarea label="Description" name="description" value={form?.values.description ?? ''} />
  <div><Button type="submit">Create project</Button></div>
</form>
