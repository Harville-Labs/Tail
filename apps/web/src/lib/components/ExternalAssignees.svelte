<script lang="ts">
import type { ExternalLinkView } from "@tail/server";
import { welcomeStepPath } from "#lib/welcome.ts";
import { enhance } from "$app/forms";
import { page } from "$app/state";

let {
  links,
  assignee,
  unlinked,
  hint,
}: {
  links: ExternalLinkView[];
  assignee: { name: string } | null;
  /** The providers this issue syncs with where the assignee has no linked account. */
  unlinked: readonly ("github" | "gitlab")[];
  /** Providers with an assignee Tail can't map, where the viewer has no linked account. */
  hint: readonly ("github" | "gitlab")[];
} = $props();

const NAMES = { github: "GitHub", gitlab: "GitLab" } as const;
const assigned = $derived(links.filter((link) => link.externalAssignees.length > 0));
const profile = (link: ExternalLinkView, login: string) =>
  `${new URL(link.externalUrl).origin}/${login}`;
const missing = $derived(unlinked.map((provider) => NAMES[provider]).join(" or "));
</script>

{#each assigned as link (link.externalUrl)}
  <div class="grid grid-cols-[6rem_1fr] items-start gap-2" data-external-assignees>
    <span></span>
    <p class="px-1 text-foreground-muted">
      Assigned on {NAMES[link.provider]} to
      {#each link.externalAssignees as login, i (login)}
        {i > 0 ? ", " : ""}<a
          href={profile(link, login)}
          rel="noopener noreferrer"
          target="_blank"
          class="underline-offset-2 hover:underline"
        >
          @{login}
        </a>
      {/each}
      {#if links.filter((other) => other.kind === "issue").length > 1}<span>
          in {link.repo}
        </span>{/if}
    </p>
  </div>
{/each}
{#each hint as provider (provider)}
  <div class="grid grid-cols-[6rem_1fr] items-start gap-2" data-account-hint>
    <span></span>
    <form
      method="POST"
      action="?/dismissAccountHint"
      use:enhance
      class="px-1 text-foreground-muted"
    >
      <a
        class="text-primary underline-offset-2 hover:underline"
        href={welcomeStepPath(page.url.pathname + page.url.search)}
      >
        Link your {NAMES[provider]} account
      </a>
      to see if this is you.
      <button type="submit" class="ml-1 underline underline-offset-2 hover:text-foreground">
        Dismiss
      </button>
    </form>
  </div>
{/each}
{#if assignee && missing}
  <div class="grid grid-cols-[6rem_1fr] items-start gap-2" data-assignee-hint>
    <span></span>
    <p class="px-1 text-foreground-muted">
      {assignee.name} has no linked {missing} account, so {missing} won't show them as assignee.
    </p>
  </div>
{/if}
