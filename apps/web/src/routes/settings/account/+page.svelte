<script lang="ts">
import { Alert, Button, Input } from '@sivir-ui/svelte';
import FormError from '#lib/components/FormError.svelte';
import FormSelect from '#lib/components/FormSelect.svelte';
import LinkedAccountList from '#lib/components/LinkedAccountList.svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import SettingsSection from '#lib/components/SettingsSection.svelte';
import { enhance } from '$app/forms';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();
const github = $derived(data.linkable.find((choice) => choice.provider === 'github'));
const gitlabs = $derived(data.linkable.filter((choice) => choice.provider === 'gitlab'));
const gitlabOptions = $derived(
  gitlabs.map((choice) => ({ value: choice.baseUrl, label: new URL(choice.webUrl).host })),
);
let gitlabBase = $derived(gitlabs[0]?.baseUrl ?? '');
const pending = $derived(form && 'gitlab' in form ? form.gitlab : null);
const retry = $derived(
  form && 'values' in form && form.values && 'token' in form.values ? form.values : null,
);
const code = $derived(pending ?? retry);
const failure = $derived(form && 'message' in form ? form.message : undefined);
const verified = $derived(form && 'verified' in form ? form.verified : null);
const hasGitHub = $derived(data.links.some((link) => link.provider === 'github'));
</script>

<svelte:head><title>Linked accounts · Tail</title></svelte:head>

<PageHeader
  title="Linked accounts"
  subtitle="Link your GitHub and GitLab accounts so issues assigned to you sync with them. Tail keeps only your username."
/>

{#if data.linked === 'github' || verified}
  <div class="mb-6 max-w-2xl">
    <Alert.Root variant="success">
      <Alert.Description>
        {verified ? `Linked @${verified} on GitLab. You can clear the code from your status now.` : 'Linked your GitHub account.'}
      </Alert.Description>
    </Alert.Root>
  </div>
{/if}

<SettingsSection title="Your accounts">
  <div class="max-w-2xl">
    <LinkedAccountList
      links={data.links}
      empty="Issues assigned to you in Tail stay unassigned on GitHub and GitLab until you link an account."
    />
  </div>
</SettingsSection>

{#if github}
  <SettingsSection
    title="GitHub"
    description="Sign in on GitHub to prove the account is yours. Tail reads your username once and doesn't keep GitHub's sign-in token."
  >
    <div>
      <Button href="/settings/account/github/link" data-sveltekit-reload>
        {hasGitHub ? 'Link a different GitHub account' : 'Link with GitHub'}
      </Button>
    </div>
  </SettingsSection>
{/if}

{#if gitlabs.length > 0}
  <SettingsSection
    title="GitLab"
    description="Tail gives you a code to put in your GitLab status message. GitLab shows statuses publicly, so Tail can check it without a token."
  >
    <div class="flex max-w-2xl flex-col gap-4">
      <FormError message={failure} />
      {#if code}
        <form method="POST" action="?/gitlabVerify" use:enhance class="flex flex-col gap-4">
          <p>
            Set your status on <a class="text-primary underline-offset-2 hover:underline" href="{code.webUrl}/-/user_settings/profile" rel="noopener noreferrer" target="_blank">GitLab</a> to include this code, then press Verify:
          </p>
          <code class="w-fit rounded-[var(--radius-md)] bg-card px-3 py-2 font-mono shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]" data-gitlab-code>{code.code}</code>
          <input type="hidden" name="token" value={code.token} />
          <input type="hidden" name="code" value={code.code} />
          <input type="hidden" name="username" value={code.username} />
          <input type="hidden" name="webUrl" value={code.webUrl} />
          <div><Button type="submit">Verify @{code.username}</Button></div>
        </form>
      {:else}
        <form method="POST" action="?/gitlabCode" use:enhance class="flex flex-col gap-4">
          {#if gitlabs.length > 1}
            <FormSelect label="GitLab" name="baseUrl" options={gitlabOptions} bind:value={gitlabBase} />
          {:else}
            <input type="hidden" name="baseUrl" value={gitlabBase} />
          {/if}
          <Input label="GitLab username" name="username" required autocomplete="off" />
          <div><Button type="submit">Get a code</Button></div>
        </form>
      {/if}
    </div>
  </SettingsSection>
{/if}

{#if !github && gitlabs.length === 0}
  <p class="max-w-prose text-foreground-muted">
    No project here syncs with GitHub or GitLab yet, so there is nothing to link.
  </p>
{/if}
