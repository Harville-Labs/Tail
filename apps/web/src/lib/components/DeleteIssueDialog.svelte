<script lang="ts">
import { AlertDialog } from '@sivir-ui/svelte';
import type { ComponentProps } from 'svelte';
import { toastFailure } from '#lib/toast-failure.ts';
import { enhance } from '$app/forms';
import DeletePlanList from './DeletePlanList.svelte';

let {
  issueKey,
  plan,
}: { issueKey: string; plan: NonNullable<ComponentProps<typeof DeletePlanList>['plan']> } =
  $props();

const id = $props.id();
</script>

<form
  method="POST"
  action="?/delete"
  id="delete-{id}"
  hidden
  use:enhance={() =>
    async ({ result, update }) => {
      if (!toastFailure(result, "Couldn't delete the issue")) await update();
    }}
></form>
<AlertDialog.Root error>
  <AlertDialog.Trigger variant="ghost" size="sm" class="justify-start text-[var(--color-error)]">
    Delete issue
  </AlertDialog.Trigger>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>Delete {issueKey}?</AlertDialog.Title>
      <AlertDialog.Description>
        This deletes the issue with its comments and attachments. It can’t be undone.
      </AlertDialog.Description>
    </AlertDialog.Header>
    <DeletePlanList {plan} />
    <AlertDialog.Footer>
      <AlertDialog.Exit variant="ghost">Keep it</AlertDialog.Exit>
      <AlertDialog.Confirm type="submit" form="delete-{id}">Delete {issueKey}</AlertDialog.Confirm>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
