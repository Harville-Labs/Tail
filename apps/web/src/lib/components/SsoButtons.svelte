<script lang="ts">
import { Button } from '@sivir-ui/svelte';
import { actionKeepingNext } from '#lib/form-action.ts';
import { page } from '$app/state';

let { providers }: { providers: { id: string; name: string }[] } = $props();
</script>

{#if providers.length > 0}
  <form method="POST" action={actionKeepingNext('sso', page.url)} class="flex flex-col gap-2">
    {#each providers as provider (provider.id)}
      <Button type="submit" name="provider" value={provider.id} variant="outline">
        Continue with {provider.name}
      </Button>
    {/each}
  </form>
{/if}
