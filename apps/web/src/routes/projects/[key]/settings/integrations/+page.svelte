<script lang="ts">
import { Alert, Badge, Button, Card, Collapsible, CopyButton, Input } from "@sivir-ui/svelte";
import { untrack } from "svelte";
import FormCheckbox from "#lib/components/FormCheckbox.svelte";
import FormError from "#lib/components/FormError.svelte";
import GitLabGuide from "#lib/components/GitLabGuide.svelte";
import ImportFields from "#lib/components/ImportFields.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import ProviderIcon from "#lib/components/ProviderIcon.svelte";
import RepositoryChecklist from "#lib/components/RepositoryChecklist.svelte";
import { budgetText, webhookNotice } from "#lib/integrations.ts";
import { formatDate } from "#lib/issues.ts";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();

const now = new Date();
const TONE = {
  success: "text-success",
  warning: "text-warning",
  neutral: "text-foreground-muted",
} as const;
const SCOPE_LABEL = {
  open: "open issues",
  since: "issues updated since",
  all: "all issues",
} as const;
const STATUS = {
  active: { label: "Syncing", variant: "success" },
  paused: { label: "Paused", variant: "secondary" },
  error: { label: "Stopped", variant: "error" },
} as const;
const NAMES = { github: "GitHub", gitlab: "GitLab" } as const;
const AUDIT = {
  "issue.deleted": "Issue deleted",
  "issue.transferred": "Issue transferred",
  "issue.delete_refused": "Issue closed instead of deleted",
  "comment.delete_refused": "Comment left in place, no longer synced",
  "milestone.deleted": "Milestone deleted",
  "label.deleted": "Label deleted",
} as const;

const installationOf = (id: number | null) =>
  data.installations.find((installation) => installation.installationId === id);

let gitlabUrl = $state(untrack(() => (form && "values" in form ? form.values?.baseUrl : "")) ?? "");
let gitlabPath = $state(untrack(() => (form && "values" in form ? form.values?.repo : "")) ?? "");
let gitlabToken = $state("");
let checking = $state(false);
let account = $state<{
  username: string;
  projects: { path: string; role: string; accessLevel: number }[];
} | null>(null);
let checkProblem = $state("");
const chosenAccess = $derived(account?.projects.find((p) => p.path === gitlabPath.trim()));
</script>

<svelte:head><title>Integrations · {data.project.name} · Tail</title></svelte:head>

<PageHeader title="Integrations" subtitle={data.project.name} />

<div class="flex max-w-3xl flex-col gap-6">
  {#if data.appNeedsUpdate}
    <p class="text-sm text-foreground-muted" data-app-needs-update>
      The GitHub App needs a few changes on GitHub. <a
        class="text-primary underline-offset-2 hover:underline"
        href="/admin/github"
      >
        See what to update
      </a>
    </p>
  {/if}
  {#if form && "connected" in form && form.connected}
    <Alert.Root variant="success">
      <Alert.Description>
        Connected {form.connected.join(", ")}. Tail is importing its issues now.
      </Alert.Description>
    </Alert.Root>
  {/if}
  {#if form && "created" in form && form.created}
    <Alert.Root variant={"failed" in form.webhook ? "warning" : "success"}>
      <Alert.Description>
        Connected {form.created}.
        {#if "failed" in form.webhook}
          Tail could not add the webhook ({form.webhook.failed}) Add it by hand with the steps under
          Webhook below.
        {:else if form.webhook.result === "created"}
          Tail added its webhook on GitLab.
        {:else if form.webhook.result === "updated"}
          The project already had Tail’s webhook, and Tail turned on the triggers it lacked.
        {:else}
          The project already had Tail’s webhook.
        {/if}
      </Alert.Description>
    </Alert.Root>
  {/if}
  {#if form && "webhook" in form && form.webhook && !("created" in form)}
    {#if "failed" in form.webhook}
      <Alert.Root variant="warning">
        <Alert.Description>
          Tail could not check its webhook on GitLab ({form.webhook.failed}) Check its triggers by
          hand with the steps under Webhook below.
        </Alert.Description>
      </Alert.Root>
    {:else if form.webhook.result === "updated" || form.webhook.result === "created"}
      <Alert.Root variant="success">
        <Alert.Description>
          Tail {form.webhook.result === "created"
            ? "added its webhook"
            : "turned on the webhook triggers it needs"} on GitLab.
        </Alert.Description>
      </Alert.Root>
    {/if}
  {/if}
  <FormError message={form && "message" in form ? form.message : undefined} />

  {#each data.integrations as integration (integration.id)}
    {@const installation = installationOf(integration.githubInstallationId)}
    {@const notice = webhookNotice(integration.webhook, integration.provider, now)}
    <Card.Root>
      <Card.Header>
        <div class="flex flex-wrap items-center gap-3">
          <ProviderIcon provider={integration.provider} />
          <Card.Title>{integration.repo}</Card.Title>
          <Badge variant={STATUS[integration.status].variant}>
            {STATUS[integration.status].label}
          </Badge>
        </div>
        <Card.Description>
          {NAMES[integration.provider]}{installation
            ? ` · through the app on ${installation.accountLogin}`
            : ""}
          ·
          {integration.lastPolledAt
            ? `last checked ${formatDate(integration.lastPolledAt)}`
            : "not checked yet"}
          · imports {SCOPE_LABEL[integration.importScope]}{integration.importSince
            ? ` ${formatDate(integration.importSince)}`
            : ""}
        </Card.Description>
      </Card.Header>
      <Card.Content class="flex flex-col gap-4">
        {#if integration.lastError}
          <p class="text-sm text-error" role="status">{integration.lastError}</p>
        {/if}
        {#if integration.status === "error" || (integration.status === "paused" && integration.lastError)}
          <form method="POST" action="?/resume" class="flex flex-wrap items-center gap-3">
            <input type="hidden" name="id" value={integration.id} />
            <p class="text-sm">
              {integration.provider === "gitlab"
                ? "Sync is stopped. Save a new token below, or resume once the problem is fixed."
                : "Sync is stopped. Resume once the problem is fixed on GitHub."}
            </p>
            <Button type="submit" variant="secondary">Resume</Button>
          </form>
        {/if}
        <div class="flex flex-col gap-1 text-sm" role="status">
          <p class={TONE[notice.tone]}>{notice.text}</p>
          {#if notice.steps.length > 0}
            <ol class="list-decimal pl-5 text-foreground-muted">
              {#each notice.steps as step (step)}<li>{step}</li>{/each}
            </ol>
          {/if}
          {#if budgetText(integration.rateLimit, now)}
            <p class="text-foreground-muted">{budgetText(integration.rateLimit, now)}</p>
          {/if}
        </div>
        <div class="flex flex-wrap gap-2">
          <form method="POST" action="?/resync">
            <input type="hidden" name="id" value={integration.id} />
            <Button type="submit" variant="secondary">Resync now</Button>
          </form>
          <form method="POST" action="?/resync">
            <input type="hidden" name="id" value={integration.id} />
            <input type="hidden" name="full" value="true" />
            <Button type="submit" variant="ghost">Full resync</Button>
          </form>
          {#if installation}
            <Button href={installation.htmlUrl} variant="ghost" target="_blank" rel="noreferrer">
              Manage on GitHub
            </Button>
          {/if}
        </div>
        {#if integration.webhookSecret}
          <Collapsible.Root>
            <Collapsible.Trigger class="text-left text-sm font-medium">Webhook</Collapsible.Trigger>
            <Collapsible.Content>
              <div class="flex flex-col gap-3 pt-3">
                <p class="text-sm text-foreground-muted">
                  To add it by hand: on GitLab, open the project’s Settings → Webhooks → Add new
                  webhook, paste the URL and the secret token below, and tick Issues events,
                  Comments, Merge request events, and Milestone events.
                </p>
                <div class="flex items-end gap-2">
                  <Input
                    class="flex-1"
                    label="Webhook URL"
                    readonly
                    value={integration.webhookUrl}
                  />
                  <CopyButton text={integration.webhookUrl} label="Copy webhook URL" />
                </div>
                <div class="flex items-end gap-2">
                  <Input
                    class="flex-1"
                    label="Secret token"
                    readonly
                    type="password"
                    value={integration.webhookSecret}
                  />
                  <CopyButton text={integration.webhookSecret} label="Copy secret token" />
                </div>
              </div>
            </Collapsible.Content>
          </Collapsible.Root>
        {/if}
        {#if integration.deletedBySync.length > 0}
          <Collapsible.Root>
            <Collapsible.Trigger class="text-left text-sm font-medium">
              Deleted by sync
            </Collapsible.Trigger>
            <Collapsible.Content>
              <p class="pt-3 text-sm text-foreground-muted">
                What sync deleted in Tail because it was deleted on {NAMES[integration.provider]},
                or could not delete there, newest first.
              </p>
              <ul class="flex flex-col gap-1 pt-2 text-sm">
                {#each integration.deletedBySync as entry (entry.id)}
                  <li class="flex flex-wrap gap-x-2">
                    <span class="text-foreground-muted">{formatDate(entry.createdAt)}</span>
                    <span>{AUDIT[entry.kind]}:</span>
                    {#if entry.externalUrl}
                      <a
                        class="underline"
                        href={entry.externalUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {entry.subject}
                      </a>
                    {:else}
                      <span>{entry.subject}</span>
                    {/if}
                  </li>
                {/each}
              </ul>
            </Collapsible.Content>
          </Collapsible.Root>
        {/if}
        <form method="POST" action="?/update" class="flex flex-col gap-3">
          <input type="hidden" name="id" value={integration.id} />
          {#if integration.provider === "gitlab"}
            <Input
              label="New token"
              name="token"
              type="password"
              autocomplete="off"
              description="Leave empty to keep the current token. A new token restarts a stopped integration."
            />
          {/if}
          <FormCheckbox
            label="Selected by default for new issues"
            name="pushNewIssues"
            checked={integration.pushNewIssues}
          />
          <FormCheckbox
            label="Pause sync"
            name="paused"
            checked={integration.status === "paused"}
          />
          <div class="flex gap-2">
            <Button type="submit" variant="secondary">Save</Button>
          </div>
        </form>
        <form method="POST" action="?/remove">
          <input type="hidden" name="id" value={integration.id} />
          <Button type="submit" variant="ghost">Remove integration</Button>
        </form>
      </Card.Content>
    </Card.Root>
  {/each}

  <Card.Root>
    <Card.Header>
      <div class="flex items-center gap-3">
        <ProviderIcon provider="github" />
        <Card.Title>Connect GitHub repositories</Card.Title>
      </div>
      <Card.Description>
        Tail connects through its GitHub App. Issues, labels, open or closed state, and comments
        sync both ways, and what Tail writes shows as {data.app
          ? `${data.app.slug}[bot]`
          : "the app’s bot"}.
      </Card.Description>
    </Card.Header>
    <Card.Content class="flex flex-col gap-6">
      {#if !data.app}
        {#if data.isAdmin}
          <p class="text-sm text-foreground-muted">
            This instance has no GitHub App yet. Create it once, then any project can use it.
          </p>
          <div><Button href="/admin/github">Create the GitHub App</Button></div>
        {:else}
          <p class="text-sm text-foreground-muted">
            This instance has no GitHub App yet. Ask an instance admin to create it under Admin →
            GitHub App.
          </p>
        {/if}
      {:else}
        {#each data.installations as installation (installation.installationId)}
          {@const open = installation.repositories.filter((r) => !r.connected)}
          <form method="POST" action="?/connectGitHub" class="flex flex-col gap-4">
            <input type="hidden" name="installationId" value={installation.installationId} />
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="font-medium">
                {installation.accountLogin}
                {#if installation.suspended}<Badge variant="warning">Suspended</Badge>{/if}
              </p>
              <Button
                href={installation.htmlUrl}
                variant="ghost"
                size="sm"
                target="_blank"
                rel="noreferrer"
              >
                Manage on GitHub
              </Button>
            </div>
            {#if installation.problem}
              <p class="text-sm text-error">{installation.problem}</p>
            {:else if installation.repositories.length === 0}
              <p class="text-sm text-foreground-muted">
                The app can see no repositories on {installation.accountLogin}. Grant it some with
                Manage on GitHub.
              </p>
            {:else}
              <RepositoryChecklist
                legend="Repositories the app can see"
                repositories={installation.repositories.map((r) => ({
                  path: r.fullName,
                  tag: r.private ? "Private" : "Public",
                  connected: r.connected,
                }))}
              />
              {#if open.length > 0}
                <ImportFields />
                <div><Button type="submit">Connect selected</Button></div>
              {/if}
            {/if}
          </form>
        {/each}
        <div class="flex flex-col gap-2">
          {#if data.installations.length > 0}
            <p class="text-sm text-foreground-muted">
              Repositories on another account or organization need the app there too.
            </p>
          {/if}
          <div>
            <Button
              href={data.installUrl ?? undefined}
              variant={data.installations.length > 0 ? "secondary" : "primary"}
            >
              {data.installations.length > 0 ? "Add to another GitHub account" : "Add to GitHub"}
            </Button>
          </div>
        </div>
      {/if}
    </Card.Content>
  </Card.Root>

  <Card.Root>
    <Card.Header>
      <div class="flex items-center gap-3">
        <ProviderIcon provider="gitlab" />
        <Card.Title>Connect a GitLab project</Card.Title>
      </div>
      <Card.Description>
        Tail signs in to GitLab with an access token for an account of its own. Tail stores the
        token encrypted.
      </Card.Description>
    </Card.Header>
    <Card.Content class="flex flex-col gap-4">
      <GitLabGuide baseUrl={gitlabUrl} projectPath={gitlabPath} />
      <form
        method="POST"
        action="?/create"
        class="flex flex-col gap-4"
        use:enhance={({ submitter }) => {
          const check = submitter?.getAttribute("formaction") === "?/checkGitLab";
          if (check) {
            checking = true;
            checkProblem = "";
          }
          return async ({ result, update }) => {
            if (!check) return update();
            checking = false;
            if (result.type === "success" && result.data?.account) {
              account = result.data.account as NonNullable<typeof account>;
            } else {
              account = null;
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
          description="Leave empty for GitLab.com. For self-managed GitLab, like https://gitlab.example.com."
          bind:value={gitlabUrl}
        />
        <Input
          label="Project path"
          name="repo"
          required
          placeholder="group/project"
          bind:value={gitlabPath}
        />
        <Input
          label="Access token"
          name="token"
          type="password"
          required
          autocomplete="off"
          bind:value={gitlabToken}
        />
        <div class="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="secondary"
            formaction="?/checkGitLab"
            disabled={checking || !gitlabToken}
          >
            {checking ? "Checking…" : "Check token"}
          </Button>
          {#if account}
            <p class="text-sm" role="status">
              Signs in as <span class="font-medium">{account.username}</span>{#if chosenAccess}, {chosenAccess.role}
                on {chosenAccess.path}{:else if gitlabPath.trim()}, with no access to {gitlabPath.trim()}{/if}.
            </p>
          {:else if checkProblem}
            <p class="text-sm text-error" role="alert">{checkProblem}</p>
          {/if}
        </div>
        {#if chosenAccess && chosenAccess.accessLevel < 40}
          <p class="text-sm text-warning">
            With {chosenAccess.role}, Tail syncs issues but cannot add the webhook. Give the account
            Maintainer, or add the webhook by hand after connecting.
          </p>
        {/if}
        <ImportFields />
        <div><Button type="submit">Connect</Button></div>
      </form>
    </Card.Content>
  </Card.Root>
</div>
