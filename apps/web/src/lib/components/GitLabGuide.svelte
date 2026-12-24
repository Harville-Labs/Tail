<script lang="ts">
import { Collapsible } from "@sivir-ui/svelte";
import { gitlabGuideLinks, isGitLabCom } from "#lib/gitlab-guide.ts";

let {
  baseUrl,
  projectPath = "",
  open = false,
}: { baseUrl: string; projectPath?: string; open?: boolean } = $props();

const links = $derived(gitlabGuideLinks(baseUrl, projectPath));
const hosted = $derived(isGitLabCom(baseUrl));
</script>

{#snippet link(href: string | null, text: string)}
  {#if href}<a
      class="text-primary underline underline-offset-2"
      {href}
      target="_blank"
      rel="noreferrer"
    >
      {text}
    </a>{:else}{text}{/if}
{/snippet}

<div class="rounded-[var(--radius-lg)] bg-muted/40 px-4 py-3">
  <Collapsible.Root {open}>
    <Collapsible.Trigger class="w-full text-left font-medium">
      How to create a service account
    </Collapsible.Trigger>
    <Collapsible.Content>
      <div class="flex flex-col gap-4 pt-3 text-sm">
        <p class="text-foreground-muted">
          Give Tail an account of its own, so its edits are labeled as Tail and the token outlives
          anyone leaving the team. Pick one of these.
        </p>

        <section class="flex flex-col gap-1.5">
          <h3 class="font-medium">A service account (recommended)</h3>
          <ol class="list-decimal pl-5 text-foreground-muted">
            {#if hosted}
              <li>
                As an Owner of the top-level group, open the group, then Settings → Service accounts
                → Add service account. Name it Tail.
              </li>
            {:else}
              <li>
                As an administrator, open Admin → Settings → Service accounts → Add service account.
                Name it Tail.
              </li>
            {/if}
            <li>
              On the account, open ⋮ → Manage access tokens → Add new token, and give it the <code>
                api
              </code> scope.
            </li>
            <li>
              Add the account to the project with the Maintainer role, in the project’s {@render link(
                links.projectMembers,
                "Manage → Members",
              )}.
            </li>
          </ol>
        </section>

        <section class="flex flex-col gap-1.5">
          <h3 class="font-medium">A regular user, if your GitLab has no Service accounts page</h3>
          <ol class="list-decimal pl-5 text-foreground-muted">
            <li>An administrator {@render link(links.newUser, "adds a user")} named tail-bot.</li>
            <li>
              Signed in as tail-bot, create a {@render link(
                links.personalTokens,
                "personal access token",
              )}
              with the <code>api</code> scope.
            </li>
            <li>Add tail-bot to the project as a Maintainer.</li>
          </ol>
        </section>

        <section class="flex flex-col gap-1.5">
          <h3 class="font-medium">A project or group access token</h3>
          <p class="text-foreground-muted">
            In the project’s {@render link(links.projectTokens, "Settings → Access tokens")}, add a
            token with the Maintainer role and the <code>api</code> scope. GitLab creates a bot user
            for it. On GitLab.com this needs Premium or Ultimate.
          </p>
        </section>

        <section class="flex flex-col gap-1.5">
          <h3 class="font-medium">Role and expiry</h3>
          <p class="text-foreground-muted">
            Maintainer lets Tail add the project’s webhook and check that it works. Reporter or
            Planner is enough to sync issues and comments, but then you add the webhook yourself.
            GitLab tokens expire within a year unless an administrator allows longer; when one does,
            sync stops with a message here, and you save a new token.
          </p>
        </section>
      </div>
    </Collapsible.Content>
  </Collapsible.Root>
</div>
