<script lang="ts">
import { Button, Card } from "@sivir-ui/svelte";
import FormError from "#lib/components/FormError.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>Link {data.provider} · Tail</title></svelte:head>

<PageHeader title="Link your {data.provider} account" subtitle={data.workspaceName} />

<Card.Root class="max-w-xl">
  <Card.Content class="flex flex-col gap-4">
    {#if form?.linked}
      <p role="status">Linked. Go back to {data.provider} and run <code>/tail</code> again.</p>
    {:else}
      <FormError message={form?.message} />
      <p>
        Issues that <strong>{data.chatName}</strong> creates from {data.provider} in
        {data.workspaceName}
        will be created as you, with your permissions. Only continue if that {data.provider} account
        is yours.
      </p>
      <form method="POST">
        <input type="hidden" name="token" value={data.token} />
        <Button type="submit">Link my account</Button>
      </form>
    {/if}
  </Card.Content>
</Card.Root>
