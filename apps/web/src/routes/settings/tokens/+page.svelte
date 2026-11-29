<script lang="ts">
import { Button, CopyButton, Input, RadioGroup } from '@sivir-ui/svelte';
import ConfirmAction from '#lib/components/ConfirmAction.svelte';
import FormError from '#lib/components/FormError.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import SettingsSection from '#lib/components/SettingsSection.svelte';
import { formatDate } from '#lib/issues.ts';
import { enhance } from '$app/forms';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();
const created = $derived(form && 'created' in form ? form.created : null);
let scope = $state('read');
let creating = $state(false);
const active = $derived(data.tokens.filter((t) => !t.revokedAt));
</script>

<svelte:head><title>API tokens · Tail</title></svelte:head>

<PageHeader title="API tokens" subtitle="Tokens let scripts, the REST API, and MCP clients act as you." />

{#if created}
  <section
    aria-labelledby="new-token"
    class="mb-8 flex flex-col gap-3 rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
  >
    <h2 id="new-token" class="text-header font-semibold">Copy {created.name} now</h2>
    <p class="text-foreground-muted">Tail stores only a hash of it, so this is the only time you can see it.</p>
    <div class="flex items-center gap-2 rounded-md bg-secondary px-3 py-2">
      <code class="min-w-0 flex-1 truncate font-mono" data-token>{created.token}</code>
      <CopyButton text={created.token} label="Copy token" />
    </div>
    <p class="text-foreground-muted">Send it as <code class="font-mono">Authorization: Bearer &lt;token&gt;</code>.</p>
  </section>
{/if}

<SettingsSection title="Your tokens">
  {#if active.length === 0}
    <p class="text-foreground-muted">No active tokens. Create one below for a script or an MCP client.</p>
  {:else}
    <ul class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]">
      {#each active as token (token.id)}
        <li class="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div class="flex min-w-0 flex-1 basis-56 flex-col">
            <span class="truncate font-medium">{token.name}</span>
            <span class="text-foreground-muted">
              <code class="font-mono text-xs">{token.prefix}…</code>
              · {token.scopes.includes('write') ? 'Read and write' : 'Read only'}
              · {token.lastUsedAt ? `used ${formatDate(token.lastUsedAt)}` : 'never used'}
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

<SettingsSection title="New token">
  <form
    method="POST"
    action="?/create"
    class="flex max-w-lg flex-col gap-4"
    use:enhance={() => {
      creating = true;
      return async ({ update }) => {
        creating = false;
        await update();
      };
    }}
  >
    <FormError message={form && 'message' in form ? form.message : undefined} />
    <Input label="Name" name="name" required maxlength={100} placeholder="CI release notes" autocomplete="off" />
    <fieldset class="flex flex-col gap-2">
      <legend class="mb-1 font-medium">Access</legend>
      <RadioGroup.Root bind:value={scope}>
        <RadioGroup.Item value="read" label="Read only" description="List and read issues and comments." />
        <RadioGroup.Item value="write" label="Read and write" description="Also create and change issues, as your role allows." />
      </RadioGroup.Root>
    </fieldset>
    <input type="hidden" name="scope" value={scope} />
    <div><Button type="submit" loading={creating}>Create token</Button></div>
  </form>
</SettingsSection>
