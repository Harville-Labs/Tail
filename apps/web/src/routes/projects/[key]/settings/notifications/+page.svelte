<script lang="ts">
import { Alert, Badge, Button, Card, Input } from '@sivir-ui/svelte';
import FormCheckbox from '#lib/components/FormCheckbox.svelte';
import FormError from '#lib/components/FormError.svelte';
import FormSelect from '#lib/components/FormSelect.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();

const workspaceOptions = $derived(data.workspaces.map((w) => ({ value: w.id, label: w.name })));
let workspaceId = $state('');
$effect.pre(() => {
  if (!workspaceId && data.workspaces[0]) workspaceId = data.workspaces[0].id;
});
const eventLabel = (value: string) => data.events.find((e) => e.value === value)?.label ?? value;
</script>

<svelte:head><title>Notifications · {data.project.name} · Tail</title></svelte:head>

<PageHeader title="Notifications" subtitle={data.project.name} />

<div class="flex max-w-3xl flex-col gap-6">
  {#if data.outcome === 'connected'}
    <Alert.Root variant="success"><Alert.Description>Slack workspace connected.</Alert.Description></Alert.Root>
  {:else if data.outcome === 'denied'}
    <Alert.Root variant="error"><Alert.Description>Slack was not connected: the install was cancelled.</Alert.Description></Alert.Root>
  {/if}
  <FormError message={form?.message} />

  <Card.Root>
    <Card.Header>
      <Card.Title>Slack workspaces</Card.Title>
      <Card.Description>
        A connected workspace can file issues with <code>/tail</code> and receive this project’s notifications.
      </Card.Description>
    </Card.Header>
    <Card.Content class="flex flex-col gap-4">
      {#if !data.slackEnabled}
        <p class="text-sm text-foreground-muted">
          Slack is off on this server. An administrator sets SLACK_SIGNING_SECRET, SLACK_CLIENT_ID, and
          SLACK_CLIENT_SECRET to turn it on; see docs/integrations/slack.md.
        </p>
      {:else}
        {#if data.workspaces.length > 0}
          <ul class="flex flex-wrap gap-2">
            {#each data.workspaces as workspace (workspace.id)}
              <li><Badge variant="secondary">{workspace.name}</Badge></li>
            {/each}
          </ul>
        {/if}
        <div>
          <Button href={data.installUrl} variant={data.workspaces.length > 0 ? 'secondary' : 'primary'}>
            {data.workspaces.length > 0 ? 'Connect another workspace' : 'Connect Slack'}
          </Button>
        </div>
      {/if}
    </Card.Content>
  </Card.Root>

  {#each data.channels as channel (channel.id)}
    <Card.Root>
      <Card.Header>
        <Card.Title>Slack · {channel.workspaceName ?? 'unknown workspace'} · {channel.externalChannelId}</Card.Title>
        <Card.Description>{channel.events.map(eventLabel).join(' · ')}</Card.Description>
      </Card.Header>
      <Card.Content>
        <form method="POST" action="?/remove">
          <input type="hidden" name="id" value={channel.id} />
          <Button type="submit" variant="ghost">Remove channel</Button>
        </form>
      </Card.Content>
    </Card.Root>
  {/each}

  {#if data.workspaces.length > 0}
    <Card.Root>
      <Card.Header>
        <Card.Title>Add a channel</Card.Title>
        <Card.Description>
          Tail posts one message per issue and edits it as the issue changes, including when it’s linked to GitHub.
          For a private channel, invite the Tail app to it first.
        </Card.Description>
      </Card.Header>
      <Card.Content>
        <form method="POST" action="?/add" class="flex flex-col gap-4">
          <FormSelect label="Workspace" name="workspaceId" options={workspaceOptions} bind:value={workspaceId} />
          <Input
            label="Channel ID"
            name="channelId"
            required
            placeholder="C0123ABCDEF"
            description="In Slack, open the channel’s details; the ID is at the bottom of the About tab."
            value={form?.values?.channelId ?? ''}
          />
          <fieldset class="flex flex-col gap-2">
            <legend class="mb-1 text-sm font-medium">Post a message when</legend>
            {#each data.events as event (event.value)}
              <FormCheckbox
                label={event.label}
                name="event:{event.value}"
                checked={event.value === 'issue.created_from_intake'}
              />
            {/each}
          </fieldset>
          <div><Button type="submit">Add channel</Button></div>
        </form>
      </Card.Content>
    </Card.Root>
  {/if}
</div>
