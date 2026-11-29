<script lang="ts">
import { Button, Checkbox, CodeBlock, CopyButton, Input, Textarea } from '@sivir-ui/svelte';
import ConfirmAction from '#lib/components/ConfirmAction.svelte';
import FormError from '#lib/components/FormError.svelte';
import SettingsSection from '#lib/components/SettingsSection.svelte';
import { intakeSnippet } from '#lib/intake-snippet.ts';
import { formatDate } from '#lib/issues.ts';
import { enhance } from '$app/forms';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();
const created = $derived(form && 'created' in form ? form.created : null);
const labelNames = $derived(new Map(data.labels.map((l) => [l.id, l.name])));
let chosen = $state<string[]>([]);
let creating = $state(false);
</script>

<svelte:head><title>Intake keys · {data.project.name} · Tail</title></svelte:head>

{#if created}
  <section
    aria-labelledby="new-key"
    class="mb-8 flex flex-col gap-3 rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
  >
    <h2 id="new-key" class="text-header font-semibold">{created.name} is ready</h2>
    <p class="text-foreground-muted">
      Paste this form into your site. Feedback it sends lands in Triage. The key is public, so it is
      safe in page source; only the allowed origins can use it from a browser.
    </p>
    <div class="flex items-center gap-2 rounded-md bg-secondary px-3 py-2">
      <code class="min-w-0 flex-1 truncate font-mono">{created.publicKey}</code>
      <CopyButton text={created.publicKey} label="Copy key" />
    </div>
    <CodeBlock code={intakeSnippet(data.origin, created.publicKey)} lang="html" />
  </section>
{/if}

<SettingsSection
  title="Intake keys"
  description="An intake key lets a feedback form on your website create issues in this project without signing in."
>
  {#if data.keys.length === 0}
    <p class="text-foreground-muted">No intake keys yet. Create one below to get an embeddable feedback form.</p>
  {:else}
    <ul class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]">
      {#each data.keys as key (key.id)}
        <li class="flex flex-wrap items-start gap-3 px-4 py-3 {key.revokedAt ? 'opacity-60' : ''}">
          <div class="flex min-w-0 flex-1 basis-64 flex-col gap-1">
            <span class="font-medium">{key.name}</span>
            <code class="truncate font-mono text-xs text-foreground-muted">{key.publicKey}</code>
            <span class="text-foreground-muted">
              {key.allowedOrigins.length ? key.allowedOrigins.join(', ') : 'No browser origins allowed'}
              {#if key.defaultLabelIds.length}
                · labels {key.defaultLabelIds.map((id) => labelNames.get(id) ?? 'deleted').join(', ')}
              {/if}
            </span>
          </div>
          {#if key.revokedAt}
            <span class="text-foreground-muted">Revoked {formatDate(key.revokedAt)}</span>
          {:else}
            <CopyButton text={key.publicKey} label="Copy key" />
            <ConfirmAction
              action="?/revoke"
              trigger="Revoke"
              title="Revoke {key.name}?"
              description="Forms using this key stop working at once. Issues it already created stay. This can't be undone; create a new key instead."
              confirm="Revoke key"
            >
              {#snippet fields()}<input type="hidden" name="id" value={key.id} />{/snippet}
            </ConfirmAction>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</SettingsSection>

<SettingsSection title="New intake key">
  <form
    method="POST"
    action="?/create"
    class="flex max-w-xl flex-col gap-4"
    use:enhance={() => {
      creating = true;
      return async ({ update }) => {
        creating = false;
        chosen = [];
        await update();
      };
    }}
  >
    <FormError message={form && 'message' in form ? form.message : undefined} />
    <Input label="Name" name="name" required maxlength={100} placeholder="Marketing site feedback" autocomplete="off" />
    <Textarea
      label="Allowed origins"
      name="origins"
      rows={3}
      placeholder="https://www.example.com"
      description="One per line. Browsers on other sites are refused. Use https://, or http://localhost while testing."
    />
    {#if data.labels.length}
      <fieldset class="flex flex-col gap-2">
        <legend class="mb-1 font-medium">Default labels</legend>
        {#each data.labels as label (label.id)}
          <Checkbox
            label={label.name}
            checked={chosen.includes(label.id)}
            onCheckedChange={(on) => {
              chosen = on ? [...chosen, label.id] : chosen.filter((id) => id !== label.id);
            }}
          />
        {/each}
        {#each chosen as id (id)}<input type="hidden" name="labelIds" value={id} />{/each}
      </fieldset>
    {/if}
    <div><Button type="submit" loading={creating}>Create key</Button></div>
  </form>
</SettingsSection>
