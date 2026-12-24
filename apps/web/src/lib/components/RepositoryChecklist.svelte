<script module lang="ts">
export type RepositoryItem = {
  path: string;
  /** Shown after the path, like "Private" or "Maintainer". */
  tag?: string;
  /** Already synced by the project, so it cannot be chosen again. */
  connected?: boolean;
};
</script>

<script lang="ts">
import { Badge, Checkbox } from "@sivir-ui/svelte";

let {
  repositories,
  name = "repo",
  legend,
  chosen = $bindable([]),
}: { repositories: RepositoryItem[]; name?: string; legend: string; chosen?: string[] } = $props();

const toggle = (path: string, on: boolean) => {
  chosen = on ? [...chosen, path] : chosen.filter((p) => p !== path);
};
</script>

<fieldset class="flex flex-col gap-1">
  <legend class="mb-2 font-medium">{legend}</legend>
  <ul
    class="flex max-h-80 flex-col overflow-y-auto rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
  >
    {#each repositories as repository (repository.path)}
      <li class="flex min-h-11 items-center gap-3 border-b border-border px-3 last:border-b-0">
        <Checkbox
          class="min-w-0 flex-1"
          label={repository.path}
          disabled={repository.connected}
          checked={repository.connected || chosen.includes(repository.path)}
          onCheckedChange={(on) => toggle(repository.path, on)}
        />
        {#if repository.connected}
          <Badge variant="secondary">Connected</Badge>
        {:else if repository.tag}
          <span class="text-sm text-foreground-muted">{repository.tag}</span>
        {/if}
      </li>
    {/each}
  </ul>
  {#each chosen as path (path)}<input type="hidden" {name} value={path} />{/each}
</fieldset>
