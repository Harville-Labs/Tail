<script lang="ts">
import { AlertDialog } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import { toastFailure } from '#lib/toast-failure.ts';
import { enhance } from '$app/forms';
import { invalidateAll } from '$app/navigation';

let {
  action,
  trigger,
  title,
  description,
  confirm,
  fields,
}: {
  action: string;
  trigger: string;
  title: string;
  description: string;
  confirm: string;
  fields: Snippet;
} = $props();

const id = $props.id();
</script>

<form
  method="POST"
  {action}
  id="confirm-{id}"
  hidden
  use:enhance={() =>
    async ({ result, update }) => {
      if (toastFailure(result)) await invalidateAll();
      else await update();
    }}
>
  {@render fields()}
</form>
<AlertDialog.Root error>
  <AlertDialog.Trigger variant="ghost" size="sm">{trigger}</AlertDialog.Trigger>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{title}</AlertDialog.Title>
      <AlertDialog.Description>{description}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Exit variant="ghost">Keep it</AlertDialog.Exit>
      <AlertDialog.Confirm type="submit" form="confirm-{id}">{confirm}</AlertDialog.Confirm>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
