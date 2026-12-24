<script lang="ts">
import { Alert } from "@sivir-ui/svelte";
import GitHubLinkButton from "#lib/components/GitHubLinkButton.svelte";
import GitLabLinkForm, { type GitLabLinkResult } from "#lib/components/GitLabLinkForm.svelte";
import LinkedAccountList from "#lib/components/LinkedAccountList.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const github = $derived(data.linkable.find((choice) => choice.provider === "github"));
const gitlabs = $derived(data.linkable.filter((choice) => choice.provider === "gitlab"));
const verified = $derived(form && "verified" in form ? form.verified : null);
const hasGitHub = $derived(data.links.some((link) => link.provider === "github"));
</script>

<svelte:head><title>Linked accounts · Tail</title></svelte:head>

<PageHeader
  title="Linked accounts"
  subtitle="Link your GitHub and GitLab accounts so issues assigned to you sync with them. Tail keeps only your username."
/>

{#if data.linked === "github" || verified}
  <div class="mb-6 max-w-2xl">
    <Alert.Root variant="success">
      <Alert.Description>
        {verified
          ? `Linked @${verified} on GitLab. You can clear the code from your status now.`
          : "Linked your GitHub account."}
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
    <div class="max-w-2xl">
      <GitHubLinkButton
        ready={data.githubRedirectReady}
        checklist={data.checklist}
        returnTo="/settings/account"
        label={hasGitHub ? "Link a different GitHub account" : "Link with GitHub"}
      />
    </div>
  </SettingsSection>
{/if}

{#if gitlabs.length > 0}
  <SettingsSection
    title="GitLab"
    description="Tail gives you a code to put in your GitLab status message. GitLab shows statuses publicly, so Tail can check it without a token."
  >
    <div class="max-w-2xl">
      <GitLabLinkForm targets={gitlabs} result={form as GitLabLinkResult} />
    </div>
  </SettingsSection>
{/if}

{#if !github && gitlabs.length === 0}
  <p class="max-w-prose text-foreground-muted">
    No project here syncs with GitHub or GitLab yet, so there is nothing to link.
  </p>
{/if}
