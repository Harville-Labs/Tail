<script lang="ts">
import Check from "@lucide/svelte/icons/check";
import { Button } from "@sivir-ui/svelte";
import FormError from "#lib/components/FormError.svelte";
import GitHubLinkButton from "#lib/components/GitHubLinkButton.svelte";
import GitLabLinkForm, { type GitLabLinkResult } from "#lib/components/GitLabLinkForm.svelte";
import Notice from "#lib/components/Notice.svelte";
import ProviderIcon from "#lib/components/ProviderIcon.svelte";
import { actionKeepingNext } from "#lib/form-action.ts";
import { page } from "$app/state";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();

const NAMES = { github: "GitHub", gitlab: "GitLab" } as const;
const result = $derived(form as GitLabLinkResult & { verified?: string });
const allLinked = $derived(data.steps.every((step) => step.login));
const host = (url: string) => new URL(url).host;
let opened = $state<string | null>(null);

/** The GitLab a pending code or a failed verify belongs to, so only its row shows the form. */
const resultHost = $derived(
  result?.gitlab?.webUrl ?? result?.values?.webUrl ?? result?.values?.baseUrl ?? null,
);
const showsForm = (step: { baseUrl: string; webUrl: string }) =>
  opened === step.baseUrl ||
  (!result?.verified && (resultHost === step.webUrl || resultHost === step.baseUrl));
const failure = $derived(resultHost ? undefined : result?.message);
</script>

<svelte:head><title>Link your accounts · Tail</title></svelte:head>

<div class="mx-auto flex w-full max-w-xl flex-col gap-6 py-6">
  <header class="flex flex-col gap-1">
    <h1 class="mb-1 text-title font-semibold">Link your accounts</h1>
    <p class="max-w-prose text-foreground-muted">
      Issues assigned to you on GitHub or GitLab become yours in Tail.
    </p>
    <p class="max-w-prose text-foreground-muted">
      Your name shows correctly on both sides. Tail keeps only your username.
    </p>
  </header>

  {#if data.linked === "github"}
    <Notice message="Linked your GitHub account." />
  {:else if result?.verified}
    <Notice
      message="Linked @{result.verified} on GitLab. You can clear the code from your status now."
    />
  {/if}
  <FormError message={failure} />

  {#if data.steps.length === 0}
    <p class="text-foreground-muted">
      No project you belong to syncs with GitHub or GitLab yet, so there is nothing to link.
    </p>
  {:else}
    <ul
      class="divide-y divide-border rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
    >
      {#each data.steps as step (`${step.provider} ${step.baseUrl}`)}
        <li class="flex flex-col gap-4 px-5 py-4" data-link-step={step.provider}>
          <div class="flex flex-wrap items-center gap-3">
            <ProviderIcon provider={step.provider} class="size-6 shrink-0" />
            <div class="min-w-0 flex-1">
              <p class="font-medium">{NAMES[step.provider]}</p>
              <p class="truncate text-sm text-foreground-muted">{host(step.webUrl)}</p>
            </div>
            {#if step.login}
              <span class="flex items-center gap-1.5 text-sm" data-linked>
                <span
                  aria-hidden="true"
                  class="grid size-5 place-items-center rounded-full bg-accent-tint text-primary"
                >
                  <Check size={12} strokeWidth={2.5} />
                </span>
                Linked as @{step.login}
              </span>
            {:else if step.provider === "github" && data.githubRedirectReady}
              <GitHubLinkButton ready checklist={null} returnTo={data.here} />
            {:else if step.provider === "gitlab" && !showsForm(step)}
              <Button variant="secondary" onclick={() => (opened = step.baseUrl)}>
                Link with GitLab
              </Button>
            {/if}
          </div>
          {#if !step.login && step.provider === "github" && !data.githubRedirectReady}
            <GitHubLinkButton ready={false} checklist={data.checklist} returnTo={data.here} />
          {:else if !step.login && step.provider === "gitlab" && showsForm(step)}
            <GitLabLinkForm targets={[step]} {result} />
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <div class="flex flex-wrap items-center justify-end gap-2">
    {#if allLinked}
      <Button href={data.next}>Continue</Button>
    {:else}
      <form method="POST" action={actionKeepingNext("skip", page.url)}>
        <Button type="submit" variant="ghost">Skip for now</Button>
      </form>
    {/if}
  </div>
</div>
