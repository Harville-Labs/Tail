<script lang="ts">
import Check from "@lucide/svelte/icons/check";
import { Alert, Button, Card, Input } from "@sivir-ui/svelte";
import { untrack } from "svelte";
import FormError from "#lib/components/FormError.svelte";
import GitHubAppForm from "#lib/components/GitHubAppForm.svelte";
import GitLabGuide from "#lib/components/GitLabGuide.svelte";
import ProviderIcon from "#lib/components/ProviderIcon.svelte";
import RepositoryChecklist, {
  type RepositoryItem,
} from "#lib/components/RepositoryChecklist.svelte";
import { keyFromRepository, keyProblem, nameFromRepository } from "#lib/project-key.ts";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();

type Stage = "choose" | "connect" | "repos" | "project";
type Account = { username: string; projects: { path: string; role: string }[] };

const STEPS = [
  { id: "choose", label: "Choose where issues live" },
  { id: "connect", label: "Connect" },
  { id: "repos", label: "Pick repositories" },
  { id: "project", label: "Create your first project" },
];

let skippedConnect = $state(false);
let account = $state<Account | null>(null);
let gitlabUrl = $state("");
let gitlabToken = $state("");
let checking = $state(false);
let checkProblem = $state("");
let reviewing = $state(false);
let chosen = $state<string[]>([]);
let name = $state("");
let key = $state("");
let keyEdited = $state(false);

const stage = $derived.by((): Stage => {
  if (skippedConnect || reviewing) return "project";
  if (!data.provider) return "choose";
  if (data.provider === "github") return data.installation ? "repos" : "connect";
  return account ? "repos" : "connect";
});
const current = $derived(STEPS.findIndex((step) => step.id === stage));

const repositories = $derived<RepositoryItem[]>(
  data.provider === "github"
    ? data.repositories.map((r) => ({ path: r.fullName, tag: r.private ? "Private" : "Public" }))
    : (account?.projects.map((p) => ({ path: p.path, tag: p.role })) ?? []),
);

const taken = $derived(new Set<string>(data.takenKeys));
$effect(() => {
  const first = chosen[0];
  if (stage !== "project" || keyEdited) return;
  untrack(() => {
    name = first ? nameFromRepository(first) : name;
    key = first ? keyFromRepository(first, taken) : key;
  });
});
const problem = $derived(
  key ? (keyProblem(key) ?? (taken.has(key) ? "Another project uses this key." : null)) : null,
);
const connecting = $derived(!skippedConnect && chosen.length > 0 ? chosen : []);

function back() {
  if (stage === "project") {
    reviewing = false;
    skippedConnect = false;
  } else if (stage === "repos" && data.provider === "gitlab") {
    account = null;
  }
}
</script>

<svelte:head><title>Set up Tail</title></svelte:head>

<div class="mx-auto flex w-full max-w-4xl flex-col gap-8 py-4">
  <header class="flex flex-wrap items-start justify-between gap-4">
    <div class="min-w-0">
      <h1 class="text-title font-semibold">Set up Tail</h1>
      <p class="mt-1 max-w-prose text-foreground-muted">
        Connect the place your issues live today, pick the repositories to sync, and create your
        first project. Each step can be skipped and done later from a project’s settings.
      </p>
    </div>
    <form method="POST" action="?/skip">
      <Button type="submit" variant="ghost">Skip setup</Button>
    </form>
  </header>

  <div class="grid gap-8 md:grid-cols-[13rem_1fr]">
    <ol aria-label="Setup progress" class="flex flex-col gap-1 md:pt-2">
      {#each STEPS as step, i (step.id)}
        {@const phase = i < current ? "done" : i === current ? "current" : "todo"}
        <li
          aria-current={phase === "current" ? "step" : undefined}
          class="flex h-8 items-center gap-2.5"
        >
          <span
            aria-hidden="true"
            class="grid size-5 shrink-0 place-items-center rounded-full text-xs font-medium tabular-nums {phase ===
            'current'
              ? 'bg-primary text-[var(--color-on-primary)]'
              : phase === 'done'
              ? 'bg-accent-tint text-primary'
              : 'text-foreground-muted shadow-[inset_0_0_0_var(--border-size)_var(--color-border-strong)]'}"
          >
            {#if phase === "done"}<Check size={12} strokeWidth={2.5} />{:else}{i + 1}{/if}
          </span>
          <span
            class={phase === "current"
              ? "font-medium text-foreground"
              : phase === "done"
              ? "text-foreground"
              : "text-foreground-muted"}
          >
            {step.label}{#if phase === "done"}<span class="sr-only"> (done)</span>{/if}
          </span>
        </li>
      {/each}
    </ol>

    <div class="flex min-w-0 flex-col gap-4">
      <FormError message={form && "message" in form ? form.message : undefined} />
      {#if form && "created" in form && form.created}
        <Alert.Root variant="warning">
          <Alert.Description>
            Created project {form.created}, but connecting its repositories failed:
            {form.connectError}
            <a
              class="underline underline-offset-2"
              href="/projects/{form.created}/settings/integrations"
            >
              Open its integrations
            </a>
            to try again.
          </Alert.Description>
        </Alert.Root>
      {/if}

      {#if stage === "choose"}
        <Card.Root>
          <Card.Header>
            <Card.Title>Where do your issues live?</Card.Title>
            <Card.Description>
              Tail keeps issues in sync both ways. You can add the other one later.
            </Card.Description>
          </Card.Header>
          <Card.Content class="flex flex-col gap-4">
            <div class="grid gap-3 sm:grid-cols-2">
              {#each [{ id: "github", title: "GitHub", text: "GitHub.com or Enterprise Server, through a GitHub App that Tail registers for you." }, { id: "gitlab", title: "GitLab", text: "GitLab.com or self-managed, through an access token for a service account." }] as const as choice (choice.id)}
                <a
                  href="?provider={choice.id}"
                  class="flex flex-col gap-3 rounded-[var(--radius-lg)] bg-card p-5 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)] transition-[box-shadow,scale] duration-[var(--motion-duration-hover)] hover:shadow-[var(--elevation-float),inset_0_0_0_var(--border-size)_var(--color-border)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none active:scale-[0.98]"
                >
                  <ProviderIcon provider={choice.id} class="size-7" />
                  <span class="text-header font-semibold">{choice.title}</span>
                  <span class="text-sm text-foreground-muted">{choice.text}</span>
                </a>
              {/each}
            </div>
            <div>
              <Button variant="ghost" onclick={() => (skippedConnect = true)}>
                Skip, create a project without sync
              </Button>
            </div>
          </Card.Content>
        </Card.Root>
      {:else if stage === "connect" && data.provider === "github"}
        <Card.Root>
          <Card.Header>
            <Card.Title>{data.app ? "Add the app to GitHub" : "Create the GitHub App"}</Card.Title>
            <Card.Description>
              {data.app
                ? "Pick the account or organization and the repositories Tail may use. GitHub sends you back here."
                : "Tail talks to GitHub as an app of its own. GitHub shows its permissions and asks you to confirm."}
            </Card.Description>
          </Card.Header>
          <Card.Content class="flex flex-col gap-4">
            {#if !data.app}
              <GitHubAppForm action="?/startApp" />
            {:else}
              {#if data.installations.length > 0}
                <ul class="flex flex-col gap-2">
                  {#each data.installations as installation (installation.installationId)}
                    <li>
                      <Button
                        href="?provider=github&installation={installation.installationId}"
                        variant="secondary"
                      >
                        Use {installation.accountLogin}
                      </Button>
                    </li>
                  {/each}
                </ul>
              {/if}
              <div>
                <Button
                  href={data.installUrl ?? undefined}
                  variant={data.installations.length > 0 ? "secondary" : "primary"}
                >
                  {data.installations.length > 0 ? "Add to another account" : "Add to GitHub"}
                </Button>
              </div>
            {/if}
            <div class="flex gap-2 pt-2">
              <Button href="/setup" variant="ghost">Back</Button>
              <Button variant="ghost" onclick={() => (skippedConnect = true)}>
                Skip this step
              </Button>
            </div>
          </Card.Content>
        </Card.Root>
      {:else if stage === "connect"}
        <Card.Root>
          <Card.Header>
            <Card.Title>Connect GitLab</Card.Title>
            <Card.Description>
              Give Tail a service account and its access token. Tail checks it before going on.
            </Card.Description>
          </Card.Header>
          <Card.Content class="flex flex-col gap-4">
            <GitLabGuide baseUrl={gitlabUrl} open />
            <form
              method="POST"
              action="?/checkGitLab"
              class="flex flex-col gap-4"
              use:enhance={() => {
                checking = true;
                checkProblem = "";
                return async ({ result }) => {
                  checking = false;
                  if (result.type === "success" && result.data?.account) {
                    account = result.data.account as Account;
                  } else {
                    checkProblem =
                      result.type === "failure"
                        ? String(result.data?.message ?? "")
                        : "Tail could not check the token.";
                  }
                };
              }}
            >
              <Input
                label="GitLab URL"
                name="baseUrl"
                placeholder="https://gitlab.com"
                description="Leave empty for GitLab.com."
                bind:value={gitlabUrl}
              />
              <Input
                label="Access token"
                name="token"
                type="password"
                required
                autocomplete="off"
                bind:value={gitlabToken}
              />
              {#if checkProblem}<p class="text-sm text-error" role="alert">{checkProblem}</p>{/if}
              <div class="flex flex-wrap gap-2">
                <Button type="submit" disabled={checking || !gitlabToken}>
                  {checking ? "Checking…" : "Check and continue"}
                </Button>
                <Button href="/setup" variant="ghost">Back</Button>
                <Button variant="ghost" onclick={() => (skippedConnect = true)}>
                  Skip this step
                </Button>
              </div>
            </form>
          </Card.Content>
        </Card.Root>
      {:else if stage === "repos"}
        <Card.Root>
          <Card.Header>
            <Card.Title>Pick repositories</Card.Title>
            <Card.Description>
              {#if data.provider === "github" && data.installation}
                The repositories the app can see on {data.installation.accountLogin}. Tail imports
                their open issues.
              {:else if account}
                Signed in to GitLab as {account.username}. These are the projects it can sync, with
                its role in each.
              {/if}
            </Card.Description>
          </Card.Header>
          <Card.Content class="flex flex-col gap-4">
            {#if data.problem}
              <p class="text-sm text-error">{data.problem}</p>
            {:else if repositories.length === 0}
              <p class="text-sm text-foreground-muted">
                {data.provider === "github"
                  ? "The app can see no repositories yet. Grant it some on GitHub, then reload this page."
                  : "This account is a member of no project yet. Add it to one as a Maintainer, then check again."}
              </p>
            {:else}
              <RepositoryChecklist legend="Repositories" {repositories} bind:chosen />
            {/if}
            <div class="flex flex-wrap gap-2">
              <Button disabled={chosen.length === 0} onclick={() => (reviewing = true)}>
                Continue
              </Button>
              {#if data.provider === "github"}
                <Button href="?provider=github" variant="ghost">Back</Button>
              {:else}
                <Button variant="ghost" onclick={back}>Back</Button>
              {/if}
              <Button
                variant="ghost"
                onclick={() => {
                  chosen = [];
                  reviewing = true;
                }}
              >
                Skip this step
              </Button>
            </div>
          </Card.Content>
        </Card.Root>
      {:else}
        <Card.Root>
          <Card.Header>
            <Card.Title>Create your first project</Card.Title>
            <Card.Description>
              {connecting.length > 0
                ? `It syncs with ${connecting.join(", ")}. Issue keys start with the project key, like ${key || "WEB"}-1.`
                : `A project holds issues, a board, and labels. Issue keys start with its key, like ${key || "WEB"}-1.`}
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <form method="POST" action="?/finish" class="flex flex-col gap-4">
              {#if connecting.length > 0}
                <input type="hidden" name="provider" value={data.provider} />
                {#if data.provider === "github"}
                  <input
                    type="hidden"
                    name="installationId"
                    value={data.installation?.installationId}
                  />
                {:else}
                  <input type="hidden" name="baseUrl" value={gitlabUrl} />
                  <input type="hidden" name="token" value={gitlabToken} />
                {/if}
                {#each connecting as repo (repo)}<input
                    type="hidden"
                    name="repo"
                    value={repo}
                  />{/each}
              {/if}
              <Input label="Name" name="name" required bind:value={name} placeholder="Web app" />
              <Input
                label="Key"
                name="key"
                required
                value={key}
                oninput={(event) => {
                  keyEdited = true;
                  key = event.currentTarget.value.toUpperCase();
                }}
                description={problem ?? "2 to 10 letters, unique on this instance."}
                class="max-w-48"
              />
              <div class="flex flex-wrap gap-2">
                <Button type="submit" disabled={Boolean(problem) || !name.trim() || !key}>
                  Create project
                </Button>
                <Button variant="ghost" onclick={back}>Back</Button>
              </div>
            </form>
          </Card.Content>
        </Card.Root>
      {/if}
    </div>
  </div>
</div>
