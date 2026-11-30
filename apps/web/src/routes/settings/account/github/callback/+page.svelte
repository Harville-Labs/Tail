<script lang="ts">
import { Button } from '@sivir-ui/svelte';
import FormError from '#lib/components/FormError.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();
</script>

<svelte:head><title>Link GitHub · Tail</title></svelte:head>

<PageHeader title="Link your GitHub account" />
<div class="flex max-w-2xl flex-col gap-4">
  <FormError message={data.message} />
  <div><Button href="/settings/account" variant="secondary">Back to linked accounts</Button></div>
</div>
