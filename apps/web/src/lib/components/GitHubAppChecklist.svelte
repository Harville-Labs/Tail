<script lang="ts">
import Check from "@lucide/svelte/icons/check";
import { Button, Card, CopyButton, Input } from "@sivir-ui/svelte";
import type { GitHubAppChecklist } from "@tail/server";
import { enhance } from "$app/forms";

let { checklist }: { checklist: GitHubAppChecklist } = $props();

const EVENT_LABELS: Record<string, string> = {
  issues: "Issues",
  issue_comment: "Issue comment",
  label: "Label",
  milestone: "Milestone",
  pull_request: "Pull request",
  sub_issues: "Sub issues",
  issue_dependencies: "Issue dependencies",
};
const missing = $derived(
  (checklist.events.missing ?? []).map((event) => EVENT_LABELS[event] ?? event),
);
const eventsDone = $derived(checklist.events.missing?.length === 0);
</script>

{#snippet mark(done: boolean)}
  <span
    aria-hidden="true"
    class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full {done
      ? 'bg-accent-tint text-primary'
      : 'shadow-[inset_0_0_0_var(--border-size)_var(--color-border-strong)]'}"
  >
    {#if done}<Check size={12} strokeWidth={2.5} />{/if}
  </span>
{/snippet}

<Card.Root data-github-app-checklist>
  <Card.Header>
    <Card.Title>Update your GitHub App</Card.Title>
    <Card.Description>
      GitHub doesn’t let Tail change an app after it is created, so these changes are made on GitHub
      by its owner.
    </Card.Description>
  </Card.Header>
  <Card.Content class="flex flex-col gap-5">
    <ol class="flex flex-col gap-5">
      <li class="flex gap-3" data-done={checklist.redirectUri.done}>
        {@render mark(checklist.redirectUri.done)}
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <div>
            <p class="font-medium">
              Redirect URI{#if checklist.redirectUri.done}<span class="sr-only"> (done)</span>{/if}
            </p>
            <p class="text-sm text-foreground-muted">
              {checklist.redirectUri.done
                ? "GitHub sends people back to Tail after they link their accounts."
                : "Under General → Identifying and authorizing users, press Add Redirect URI (formerly Callback URL) and paste this. Linking GitHub accounts fails until it is there."}
            </p>
          </div>
          {#if !checklist.redirectUri.done}
            <div class="flex items-end gap-2">
              <Input
                class="flex-1"
                label="Redirect URI"
                readonly
                value={checklist.redirectUri.url}
              />
              <CopyButton text={checklist.redirectUri.url} label="Copy redirect URI" />
            </div>
            <form method="POST" action="?/confirmRedirectUri" use:enhance>
              <Button type="submit" variant="secondary">I’ve added it</Button>
            </form>
          {/if}
        </div>
      </li>
      <li class="flex gap-3" data-done={eventsDone}>
        {@render mark(eventsDone)}
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <p class="font-medium">
            Webhook events{#if eventsDone}<span class="sr-only"> (done)</span>{/if}
          </p>
          <p class="text-sm text-foreground-muted">
            {#if checklist.events.error}
              Tail couldn’t ask GitHub which events the app has: {checklist.events.error}
            {:else if eventsDone}
              The app sends every event Tail syncs.
            {:else}
              Under Permissions &amp; events → Subscribe to events, tick <span
                class="font-medium text-foreground"
              >
                {missing.join(", ")}
              </span>, then save. Tail reads the events back from GitHub when you reload this page.
            {/if}
          </p>
        </div>
      </li>
    </ol>
    <div>
      <Button href={checklist.settingsUrl} variant="secondary" target="_blank" rel="noreferrer">
        Open the app’s settings on GitHub
      </Button>
    </div>
  </Card.Content>
</Card.Root>
