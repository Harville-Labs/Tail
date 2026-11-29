<script lang="ts">
import { DropdownMenu } from '@sivir-ui/svelte';
import type { ExternalLinkView, IssueRepositoryView } from '@tail/server';
import { toastFailure } from '#lib/toast-failure.ts';
import { enhance } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import ProviderIcon from './ProviderIcon.svelte';

let {
  links,
  repositories,
  canAdd,
}: {
  links: ExternalLinkView[];
  repositories: IssueRepositoryView[];
  canAdd: boolean;
} = $props();

const pending = $derived(repositories.filter((r) => r.state === 'pending'));
const available = $derived(repositories.filter((r) => r.state === 'available'));

let form = $state<HTMLFormElement>();
let chosen = $state<HTMLInputElement>();

function add(id: string) {
  if (!form || !chosen) return;
  chosen.value = id;
  form.requestSubmit();
}
</script>

{#if links.length || pending.length || (canAdd && available.length)}
  <div class="mt-3 flex flex-col gap-2 border-t border-border pt-4" data-issue-repositories>
    <h2 class="text-foreground-muted">Synced with</h2>
    <ul class="flex flex-col gap-1.5">
      {#each links as link (link.externalUrl)}
        <li>
          <a
            href={link.externalUrl}
            rel="noopener noreferrer"
            target="_blank"
            class="flex items-center gap-2 rounded-md py-1 hover:text-foreground-muted"
          >
            <ProviderIcon provider={link.provider} />
            <span class="truncate">{link.repo}{link.externalNumber !== null ? `#${link.externalNumber}` : ''}</span>
          </a>
        </li>
      {/each}
      {#each pending as repository (repository.id)}
        <li class="flex items-center gap-2 py-1 text-foreground-muted">
          <ProviderIcon provider={repository.provider} />
          <span class="truncate">Opening in {repository.repo}…</span>
        </li>
      {/each}
    </ul>
    {#if canAdd && available.length}
      <form
        method="POST"
        action="?/addRepository"
        bind:this={form}
        use:enhance={() =>
          async ({ result, update }) => {
            if (toastFailure(result, "Couldn't open the issue there")) await invalidateAll();
            else await update({ reset: false });
          }}
      >
        <input type="hidden" name="repository" bind:this={chosen} />
        <DropdownMenu.Root>
          <DropdownMenu.Trigger variant="ghost" size="sm" class="text-foreground-muted">
            Also open in…
          </DropdownMenu.Trigger>
          <DropdownMenu.Content>
            {#each available as repository (repository.id)}
              <DropdownMenu.Item callback={() => add(repository.id)}>{repository.repo}</DropdownMenu.Item>
            {/each}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </form>
    {/if}
  </div>
{/if}
