<script lang="ts">
import { Button } from "@sivir-ui/svelte";
import type { GitHubAppChecklist as Checklist } from "@tail/server";
import GitHubAppChecklist from "./GitHubAppChecklist.svelte";

let {
  ready,
  checklist,
  returnTo,
  label = "Link with GitHub",
}: {
  /** Whether GitHub accepts Tail's redirect URI yet. */
  ready: boolean;
  /** What is left on the app, for an instance admin; null for everyone else. */
  checklist: Checklist | null;
  returnTo: string;
  label?: string;
} = $props();
</script>

{#if ready}
  <div>
    <Button
      href="/settings/account/github/link?return={encodeURIComponent(returnTo)}"
      data-sveltekit-reload
    >
      {label}
    </Button>
  </div>
{:else if checklist}
  <GitHubAppChecklist {checklist} />
{:else}
  <p class="text-foreground-muted" data-github-not-ready>
    Your admin needs to finish setting up the GitHub App before you can link GitHub.
  </p>
{/if}
