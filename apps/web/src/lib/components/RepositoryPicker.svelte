<script lang="ts">
import { Label } from "@sivir-ui/svelte";
import type { RepositoryView } from "@tail/server";
import MultiSelectField from "./MultiSelectField.svelte";

let { repositories }: { repositories: RepositoryView[] } = $props();

let chosen = $state<string[]>([]);

$effect.pre(() => {
  chosen = repositories.filter((r) => r.selectedByDefault).map((r) => r.id);
});

const PROVIDERS = { github: "GitHub", gitlab: "GitLab" } as const;
const options = $derived(
  repositories.map((r) => ({ value: r.id, label: `${r.repo} (${PROVIDERS[r.provider]})` })),
);
</script>

{#if repositories.length}
  <div class="flex min-w-0 flex-col gap-1.5" data-repository-picker>
    <Label>Repositories</Label>
    <input type="hidden" name="repositoriesChosen" value="1" />
    <MultiSelectField label="Repositories" {options} bind:chosen none="Tail only" max={2} />
    {#each chosen as id (id)}
      <input type="hidden" name="repositories" value={id} />
    {/each}
    <p class="text-foreground-muted">
      {chosen.length
        ? "Sync opens the issue in each chosen repository."
        : "The issue stays in Tail only."}
    </p>
  </div>
{/if}
