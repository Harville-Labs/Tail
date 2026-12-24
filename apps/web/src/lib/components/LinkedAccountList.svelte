<script lang="ts">
import type { AccountLinkView } from "@tail/server";
import ConfirmAction from "./ConfirmAction.svelte";
import EmptyState from "./EmptyState.svelte";
import ProviderIcon from "./ProviderIcon.svelte";

let { links, empty }: { links: AccountLinkView[]; empty: string } = $props();

const PROVIDER_NAMES = { github: "GitHub", gitlab: "GitLab" } as const;
const VERIFIED = {
  github_oauth: "Signed in on GitHub",
  gitlab_status: "Checked with a GitLab status code",
  admin: "Set by an instance admin",
} as const;
const host = (url: string) => new URL(url).host;
</script>

{#if links.length === 0}
  <EmptyState title="No linked accounts" description={empty} />
{:else}
  <ul
    class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
  >
    {#each links as link (link.id)}
      <li class="flex items-center gap-3 px-4 py-3">
        <ProviderIcon provider={link.provider} class="size-5 shrink-0" />
        <span class="flex min-w-0 flex-1 flex-col">
          <a
            href="{link.webUrl}/{link.login}"
            rel="noopener noreferrer"
            target="_blank"
            class="truncate font-medium underline-offset-2 hover:underline"
          >
            @{link.login}
          </a>
          <span class="truncate text-foreground-muted">
            {PROVIDER_NAMES[link.provider]} at {host(link.webUrl)} · {VERIFIED[link.verifiedVia]}
          </span>
        </span>
        <ConfirmAction
          action="?/unlink"
          trigger="Unlink"
          title="Unlink @{link.login}?"
          description="Sync stops mapping {PROVIDER_NAMES[
            link.provider
          ]} assignments for @{link.login} to this Tail user. Issues keep their assignees on both sides."
          confirm="Unlink"
        >
          {#snippet fields()}<input type="hidden" name="id" value={link.id} />{/snippet}
        </ConfirmAction>
      </li>
    {/each}
  </ul>
{/if}
