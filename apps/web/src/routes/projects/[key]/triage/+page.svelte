<script lang="ts">
import { Button, toast } from "@sivir-ui/svelte";
import { flip } from "svelte/animate";
import { prefersReducedMotion } from "svelte/motion";
import { fade } from "svelte/transition";
import { allowed } from "#lib/access.ts";
import EmptyState from "#lib/components/EmptyState.svelte";
import LabelChips from "#lib/components/LabelChips.svelte";
import { formatDate, TYPE_LABELS } from "#lib/issues.ts";
import { deserialize } from "$app/forms";
import { invalidateAll } from "$app/navigation";
import type { PageData } from "./$types";

let { data }: { data: PageData } = $props();
const canTriage = $derived(allowed(data.project.role, "issue.triage"));
const base = $derived(`/projects/${data.project.key}`);
let busy = $state<string | null>(null);

async function decide(
  id: string,
  version: number,
  decision: "accept" | "cancel" | "undo",
  undoTo?: string,
) {
  const body = new FormData();
  body.set("id", id);
  body.set("version", String(version));
  body.set("decision", decision);
  if (undoTo) body.set("status", undoTo);
  busy = id;
  const response = await fetch("?/decide", {
    method: "POST",
    body,
    headers: { "x-sveltekit-action": "true" },
  });
  const result = deserialize(await response.text());
  busy = null;
  await invalidateAll();
  if (result.type !== "success" || !result.data) {
    const message = result.type === "failure" ? String(result.data?.message) : "Try again.";
    toast.error("The issue was not moved", { description: message });
    return;
  }
  const moved = result.data as { key: string; version: number; status: string; previous: string };
  if (decision === "undo") return;
  toast.success(`${moved.key} moved to ${moved.status}`, {
    actions: [{
      label: "Undo",
      callback: () => void decide(id, moved.version, "undo", moved.previous),
    }],
  });
}
</script>

<svelte:head><title>Triage · {data.project.name} · Tail</title></svelte:head>

<p class="mb-4 text-foreground-muted">
  New issues and feedback from intake forms wait here until someone accepts them into the backlog or
  cancels them.
</p>

<div
  class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
>
  {#if data.issues.length === 0}
    <EmptyState
      title="Triage is clear"
      description="Feedback sent through an intake key and new issues filed without a status land here."
    />
  {:else}
    <ul class="divide-y divide-border">
      {#each data.issues as issue (issue.id)}
        <li
          animate:flip={{ duration: prefersReducedMotion.current ? 0 : 180 }}
          out:fade={{ duration: prefersReducedMotion.current ? 0 : 120 }}
          class="flex flex-wrap items-center gap-3 px-4 py-3"
        >
          <div class="flex min-w-0 flex-1 basis-64 flex-col gap-1">
            <a
              href="{base}/issues/{issue.number}"
              class="truncate font-medium hover:underline"
              title={issue.title}
            >
              {issue.title}
            </a>
            <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-foreground-muted">
              <span>{issue.key}</span>
              <span>{TYPE_LABELS[issue.type]}</span>
              <span>{issue.reporter?.name ?? issue.reporterEmail ?? "Anonymous feedback"}</span>
              <span>{formatDate(issue.createdAt)}</span>
              <LabelChips labels={issue.labels} />
            </p>
          </div>
          {#if canTriage}
            <div class="flex gap-2">
              <Button
                size="sm"
                variant="ghost"
                disabled={busy === issue.id}
                onclick={() => decide(issue.id, issue.version, "cancel")}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                loading={busy === issue.id}
                onclick={() => decide(issue.id, issue.version, "accept")}
              >
                Accept
              </Button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>
