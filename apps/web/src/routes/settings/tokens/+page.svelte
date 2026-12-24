<script lang="ts">
import { Badge, Button, CodeBlock, CopyButton } from "@sivir-ui/svelte";
import ConfirmAction from "#lib/components/ConfirmAction.svelte";
import CreateTokenDialog from "#lib/components/CreateTokenDialog.svelte";
import EmptyState from "#lib/components/EmptyState.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import { formatDate } from "#lib/issues.ts";
import {
  AUTH_HEADER_EXAMPLE,
  curlExample,
  mcpClientConfig,
  tokenEndpoints,
} from "#lib/token-snippets.ts";
import type { ActionData, PageData } from "./$types";

const DOCS = "https://harville-labs.github.io/Tail";
const PANEL =
  "rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]";

let { data, form }: { data: PageData; form: ActionData } = $props();
let dialogOpen = $state(false);
let dismissed = $state<string | null>(null);
const created = $derived(
  form && "created" in form && form.created && form.created.id !== dismissed ? form.created : null,
);
const failure = $derived(form && "message" in form ? form.message : undefined);
const active = $derived(data.tokens.filter((t) => !t.revokedAt));
const endpoints = $derived(tokenEndpoints(data.origin));
const now = new Date();

$effect(() => {
  if (failure) dialogOpen = true;
});
</script>

<svelte:head><title>API tokens · Tail</title></svelte:head>

<PageHeader title="API tokens" subtitle="Let scripts and AI assistants use Tail as you.">
  {#snippet actions()}
    {#if active.length > 0}
      <Button onclick={() => (dialogOpen = true)}>Create token</Button>
    {/if}
  {/snippet}
</PageHeader>

{#if created}
  <section
    aria-labelledby="new-token"
    class="mb-8 flex flex-col gap-4 rounded-[var(--radius-lg)] bg-accent-tint p-5 shadow-[inset_0_0_0_var(--border-size)_var(--color-primary)]"
  >
    <div>
      <h2 id="new-token" class="text-header font-semibold">Copy your new token</h2>
      <p class="mt-1 text-foreground-muted">
        {created.name}. You won't see it again: Tail keeps only a hash of it.
      </p>
    </div>
    <div
      class="flex items-center gap-2 rounded-[var(--radius-md)] bg-card px-3 py-2 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
    >
      <code class="min-w-0 flex-1 truncate font-mono" data-token>{created.token}</code>
      <CopyButton text={created.token} label="Copy token" />
    </div>
    <div class="flex flex-col gap-2">
      <p class="font-medium">Use it</p>
      <CodeBlock
        tabs={[
          {
            label: "MCP client config",
            lang: "json",
            code: mcpClientConfig(data.origin, created.token),
          },
          { label: "curl", lang: "bash", code: curlExample(data.origin, created.token) },
        ]}
      />
    </div>
    <div>
      <Button variant="secondary" onclick={() => (dismissed = created?.id ?? null)}>Done</Button>
    </div>
  </section>
{/if}

<SettingsSection
  title="Connect"
  description="Point an MCP client or a script at these addresses and send the token in the Authorization header."
>
  <dl class="divide-y divide-border overflow-hidden {PANEL}">
    {#each [{ label: "MCP endpoint", value: endpoints.mcp, copy: true }, { label: "REST API", value: endpoints.rest, copy: true }, { label: "Header", value: AUTH_HEADER_EXAMPLE, copy: false }] as row (row.label)}
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
        <dt class="w-32 shrink-0 text-foreground-muted">{row.label}</dt>
        <dd class="flex min-w-0 flex-1 items-center gap-2">
          <code class="min-w-0 flex-1 truncate font-mono text-sm">{row.value}</code>
          {#if row.copy}<CopyButton text={row.value} label="Copy {row.label}" />{/if}
        </dd>
      </div>
    {/each}
  </dl>
  <p class="text-foreground-muted">
    Setup for Claude Code, Cursor, and other clients is in the
    <a
      class="text-primary underline-offset-2 hover:underline"
      href="{DOCS}/mcp/"
      target="_blank"
      rel="noopener noreferrer"
    >
      MCP guide
    </a>. Endpoints and errors are in the
    <a
      class="text-primary underline-offset-2 hover:underline"
      href="{DOCS}/api/"
      target="_blank"
      rel="noopener noreferrer"
    >
      REST API reference
    </a>.
  </p>
</SettingsSection>

<SettingsSection title="Your tokens">
  {#if active.length === 0}
    <div class={PANEL}>
      <EmptyState
        title="No tokens yet"
        description="Create a token to connect an AI assistant over MCP or to call the REST API from a script."
      >
        {#snippet action()}<Button onclick={() => (dialogOpen = true)}>
            Create token
          </Button>{/snippet}
      </EmptyState>
    </div>
  {:else}
    <ul class="divide-y divide-border overflow-hidden {PANEL}" aria-label="Your tokens">
      {#each active as token (token.id)}
        {@const expired = token.expiresAt !== null && token.expiresAt < now}
        <li class="flex items-center gap-3 px-4 py-3" data-token-row>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <span class="flex min-w-0 flex-wrap items-center gap-2">
              <span class="truncate font-medium">{token.name}</span>
              <Badge variant={token.scopes.includes("write") ? "info" : "secondary"}>
                {token.scopes.includes("write") ? "Read and write" : "Read only"}
              </Badge>
              {#if expired}<Badge variant="error">Expired</Badge>{/if}
            </span>
            <span class="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-foreground-muted">
              <code class="font-mono text-xs leading-5">{token.prefix}…</code>
              <span>Created {formatDate(token.createdAt)}</span>
              <span>
                {token.lastUsedAt ? `Last used ${formatDate(token.lastUsedAt)}` : "Never used"}
              </span>
              <span>
                {#if token.expiresAt}
                  {expired ? "Expired" : "Expires"} {formatDate(token.expiresAt)}
                {:else}
                  Never expires
                {/if}
              </span>
            </span>
          </div>
          <ConfirmAction
            action="?/revoke"
            trigger="Revoke"
            title="Revoke {token.name}?"
            description="Anything using this token stops working at once. This can't be undone; create a new token instead."
            confirm="Revoke token"
          >
            {#snippet fields()}<input type="hidden" name="id" value={token.id} />{/snippet}
          </ConfirmAction>
        </li>
      {/each}
    </ul>
  {/if}
</SettingsSection>

<CreateTokenDialog bind:open={dialogOpen} message={failure} />
