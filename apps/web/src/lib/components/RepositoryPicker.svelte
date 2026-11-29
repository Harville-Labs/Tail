<script lang="ts">
import { Badge, Checkbox } from '@sivir-ui/svelte';
import type { RepositoryView } from '@tail/server';

let { repositories }: { repositories: RepositoryView[] } = $props();

let chosen = $state<string[]>([]);

$effect.pre(() => {
  chosen = repositories.filter((r) => r.selectedByDefault).map((r) => r.id);
});

const PROVIDERS = { github: 'GitHub', gitlab: 'GitLab' } as const;
</script>

{#if repositories.length}
  <fieldset class="flex flex-col gap-2" data-repository-picker>
    <legend class="mb-1 font-medium">Repositories</legend>
    <input type="hidden" name="repositoriesChosen" value="1" />
    {#each repositories as repository (repository.id)}
      <div class="flex items-center gap-2">
        <Checkbox
          label={repository.repo}
          checked={chosen.includes(repository.id)}
          onCheckedChange={(on) => {
            chosen = on
              ? [...chosen, repository.id]
              : chosen.filter((id) => id !== repository.id);
          }}
        />
        <Badge variant="outline">{PROVIDERS[repository.provider]}</Badge>
      </div>
    {/each}
    {#each chosen as id (id)}
      <input type="hidden" name="repositories" value={id} />
    {/each}
    <p class="text-foreground-muted">
      {chosen.length ? 'Sync opens the issue in each checked repository.' : 'The issue stays in Tail only.'}
    </p>
  </fieldset>
{/if}
