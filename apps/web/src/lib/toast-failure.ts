import { toast } from '@sivir-ui/svelte';
import type { ActionResult } from '$app/forms';

/** Shows a failed form action as an error toast; other results pass through untouched. */
export function toastFailure(result: ActionResult, title = 'That did not work'): boolean {
  if (result.type === 'failure') {
    toast.error(title, { description: String(result.data?.message ?? 'Try again.') });
    return true;
  }
  if (result.type === 'error') {
    toast.error(title, { description: String(result.error?.message ?? 'Try again.') });
    return true;
  }
  return false;
}
