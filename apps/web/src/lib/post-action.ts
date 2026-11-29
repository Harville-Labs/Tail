import { deserialize } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import { toastFailure } from './toast-failure.ts';

/**
 * Posts to a form action on the current page from script, the way `use:enhance` would, then
 * reloads the page's data. A failure shows as a toast titled `failure`. Returns whether it worked.
 */
export async function postAction(
  action: string,
  fields: Record<string, string>,
  failure: string,
): Promise<boolean> {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  const response = await fetch(action, {
    method: 'POST',
    body,
    headers: { 'x-sveltekit-action': 'true' },
  });
  const result = deserialize(await response.text());
  const failed = toastFailure(result, failure);
  await invalidateAll();
  return !failed;
}
