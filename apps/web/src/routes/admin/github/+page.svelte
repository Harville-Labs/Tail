<script lang="ts">
import { Alert, Badge, Button, Card } from "@sivir-ui/svelte";
import ConfirmAction from "#lib/components/ConfirmAction.svelte";
import FormError from "#lib/components/FormError.svelte";
import GitHubAppChecklist from "#lib/components/GitHubAppChecklist.svelte";
import GitHubAppForm from "#lib/components/GitHubAppForm.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import { formatDate } from "#lib/issues.ts";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>GitHub App · Instance admin · Tail</title></svelte:head>

<PageHeader
  title="GitHub App"
  subtitle="Tail connects to GitHub through one app per instance. Project maintainers add it to their GitHub accounts and pick repositories."
/>

<div class="flex max-w-3xl flex-col gap-6">
  {#if data.created}
    <Alert.Root variant="success">
      <Alert.Description>
        The GitHub App is ready. Projects can now add it to GitHub from Settings → Integrations.
      </Alert.Description>
    </Alert.Root>
  {/if}
  <FormError message={form && "message" in form ? form.message : undefined} />

  {#if data.checklist}
    <GitHubAppChecklist checklist={data.checklist} />
  {/if}
  {#if data.app}
    <Card.Root>
      <Card.Header>
        <div class="flex flex-wrap items-center gap-3">
          <Card.Title>{data.app.name}</Card.Title>
          {#if data.checklist}<Badge variant="warning">Needs updating</Badge>{:else}<Badge
              variant="success"
            >
              Ready
            </Badge>{/if}
        </div>
        <Card.Description>
          {data.app.slug}[bot] writes the issues and comments Tail sends ·
          {data.app.ownerLogin ? `owned by ${data.app.ownerLogin} · ` : ""}created
          {formatDate(data.app.createdAt)}
        </Card.Description>
      </Card.Header>
      <Card.Content class="flex flex-col gap-5">
        <dl class="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt class="text-foreground-muted">App ID</dt>
          <dd class="tabular-nums">{data.app.appId}</dd>
          <dt class="text-foreground-muted">GitHub</dt>
          <dd>{data.app.webUrl}</dd>
          <dt class="text-foreground-muted">Webhook</dt>
          <dd>{data.origin}/webhooks/github</dd>
        </dl>
        <section class="flex flex-col gap-2">
          <h2 class="font-medium">Installed on</h2>
          {#if data.installations.length === 0}
            <p class="text-sm text-foreground-muted">No GitHub account has added the app yet.</p>
          {:else}
            <ul class="flex flex-col gap-1 text-sm">
              {#each data.installations as installation (installation.installationId)}
                <li class="flex items-center gap-2">
                  <a
                    class="underline underline-offset-2"
                    href={installation.htmlUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {installation.accountLogin}
                  </a>
                  {#if installation.suspended}<Badge variant="warning">Suspended</Badge>{/if}
                </li>
              {/each}
            </ul>
          {/if}
        </section>
        <div class="flex flex-wrap gap-2">
          <Button href={data.app.htmlUrl} variant="secondary" target="_blank" rel="noreferrer">
            Open on GitHub
          </Button>
          <ConfirmAction
            action="?/remove"
            trigger="Remove from Tail"
            title="Remove the GitHub App from Tail?"
            description="Every GitHub repository stops syncing until a new app is created and connected. The app stays on GitHub; delete it there too."
            confirm="Remove app"
          >
            {#snippet fields()}{/snippet}
          </ConfirmAction>
        </div>
      </Card.Content>
    </Card.Root>
  {:else}
    <Card.Root>
      <Card.Header>
        <Card.Title>Create the GitHub App</Card.Title>
        <Card.Description>
          GitHub shows the app with its permissions (issues read and write, pull requests and
          metadata read) and asks you to confirm. You can change its name there. Tail stores its
          keys encrypted.
        </Card.Description>
      </Card.Header>
      <Card.Content>
        <GitHubAppForm action="?/start" />
      </Card.Content>
    </Card.Root>
  {/if}
</div>
