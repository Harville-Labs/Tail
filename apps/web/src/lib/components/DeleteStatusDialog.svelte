<script lang="ts">
import { AlertDialog, Button } from '@sivir-ui/svelte';
import { type ProjectStatus, syncStateOf } from '@tail/domain';
import { toastFailure } from '#lib/toast-failure.ts';
import { enhance } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import FormSelect from './FormSelect.svelte';

let {
  status,
  statuses,
  issueCount,
  blocked,
}: {
  status: ProjectStatus;
  statuses: readonly ProjectStatus[];
  issueCount: number;
  /** Why the status can't be deleted, or null when it can. */
  blocked: string | null;
} = $props();

const id = $props.id();
const others = $derived(statuses.filter((s) => s.id !== status.id));
const fallback = $derived(
  others.find((s) => s.category === status.category) ??
    others.find((s) => syncStateOf(s) === syncStateOf(status)) ??
    others[0],
);
let chosen = $state('');
const replacementId = $derived(chosen || fallback?.id || '');
const replacement = $derived(others.find((s) => s.id === replacementId));
const flips = $derived(replacement && syncStateOf(replacement) !== syncStateOf(status));
const plural = $derived(issueCount === 1 ? 'issue' : 'issues');
</script>

{#if blocked}
  <Button variant="ghost" size="sm" disabled title={blocked}>Delete</Button>
{:else}
  <form
    method="POST"
    action="?/remove"
    id="delete-{id}"
    hidden
    use:enhance={() =>
      async ({ result, update }) => {
        if (toastFailure(result, "Couldn't delete the status")) await invalidateAll();
        else await update();
      }}
  >
    <input type="hidden" name="id" value={status.id} />
    {#if issueCount > 0}<input type="hidden" name="replacementId" value={replacementId} />{/if}
  </form>
  <AlertDialog.Root error>
    <AlertDialog.Trigger variant="ghost" size="sm" aria-label="Delete {status.name}">Delete</AlertDialog.Trigger>
    <AlertDialog.Content>
      <AlertDialog.Header>
        <AlertDialog.Title>Delete the {status.name} status?</AlertDialog.Title>
        <AlertDialog.Description>
          {#if issueCount === 0}
            No issues are in it. This can't be undone.
          {:else}
            {issueCount} {plural} {issueCount === 1 ? 'is' : 'are'} in {status.name}. Choose where {issueCount === 1
              ? 'it goes'
              : 'they go'}.
          {/if}
        </AlertDialog.Description>
      </AlertDialog.Header>
      {#if issueCount > 0}
        <div class="flex flex-col gap-2">
          <FormSelect
            label="Move {plural} to"
            name="replacement-choice"
            options={others.map((s) => ({ value: s.id, label: s.name }))}
            bind:value={() => replacementId, (next) => (chosen = next)}
          />
          {#if flips && replacement}
            <p class="text-foreground-muted">
              {replacement.name} is {syncStateOf(replacement)}, so the {plural} will be {syncStateOf(replacement) === 'closed'
                ? 'closed'
                : 'reopened'}, synced to GitHub and GitLab, and noted in each issue's activity.
            </p>
          {/if}
        </div>
      {/if}
      <AlertDialog.Footer>
        <AlertDialog.Exit variant="ghost">Keep it</AlertDialog.Exit>
        <AlertDialog.Confirm type="submit" form="delete-{id}">Delete status</AlertDialog.Confirm>
      </AlertDialog.Footer>
    </AlertDialog.Content>
  </AlertDialog.Root>
{/if}
