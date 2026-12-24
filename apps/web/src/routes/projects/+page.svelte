<script lang="ts">
import { Badge, Button } from "@sivir-ui/svelte";
import EmptyState from "#lib/components/EmptyState.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import ProjectAvatar from "#lib/components/ProjectAvatar.svelte";
import { ROLE_LABELS } from "#lib/roles.ts";
import type { PageData } from "./$types";

let { data }: { data: PageData } = $props();
</script>

<svelte:head><title>Projects · Tail</title></svelte:head>

<PageHeader title="Projects">
  {#snippet actions()}
    {#if data.projects.length > 0}<Button href="/projects/new">New project</Button>{/if}
  {/snippet}
</PageHeader>

{#if data.projects.length === 0}
  <div
    class="rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
  >
    <EmptyState
      title="No projects yet"
      description="A project holds issues, a board, labels, and members. Create one, or ask a project owner to add you."
    >
      {#snippet action()}<Button href="/projects/new">New project</Button>{/snippet}
    </EmptyState>
  </div>
{:else}
  <ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {#each data.projects as project (project.id)}
      {@const open = data.openIssues[project.id] ?? 0}
      <li>
        <a
          href="/projects/{project.key}"
          class="flex h-full flex-col gap-1.5 rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)] transition-[box-shadow,transform] duration-[var(--motion-duration-hover)] hover:shadow-[var(--elevation-float),inset_0_0_0_var(--border-size)_var(--color-border)] active:scale-[0.98]"
        >
          <span class="flex items-center gap-2">
            <ProjectAvatar name={project.name} />
            <span class="min-w-0 flex-1 truncate font-medium">{project.name}</span>
            <span class="text-sm text-foreground-muted">{project.key}</span>
          </span>
          <span class="truncate text-foreground-muted" title={project.description || undefined}>
            {project.description || "No description"}
          </span>
          <span
            class="mt-auto flex items-center justify-between gap-2 pt-3 text-sm text-foreground-muted"
          >
            <span class="tabular-nums">{open} open {open === 1 ? "issue" : "issues"}</span>
            {#if project.role}<Badge variant="secondary">{ROLE_LABELS[project.role]}</Badge>{/if}
          </span>
        </a>
      </li>
    {/each}
  </ul>
{/if}
