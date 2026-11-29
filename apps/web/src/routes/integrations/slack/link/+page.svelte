<script lang="ts">
import { Button, Card } from '@sivir-ui/svelte';
import FormError from '#lib/components/FormError.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>Link Slack · Tail</title></svelte:head>

<PageHeader title="Link your Slack account" subtitle={data.workspaceName} />

<Card.Root class="max-w-xl">
  <Card.Content class="flex flex-col gap-4">
    {#if form?.linked}
      <p role="status">Linked. Go back to Slack and run <code>/tail</code> again.</p>
    {:else}
      <FormError message={form?.message} />
      <p>
        Issues that <strong>{data.slackName}</strong> creates from Slack in {data.workspaceName} will be
        created as you, with your permissions. Only continue if that Slack account is yours.
      </p>
      <form method="POST">
        <input type="hidden" name="token" value={data.token} />
        <Button type="submit">Link my account</Button>
      </form>
    {/if}
  </Card.Content>
</Card.Root>
