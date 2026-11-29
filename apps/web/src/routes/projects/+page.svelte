<script lang="ts">
import { Button, Card } from '@sivir-ui/svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();
</script>

<svelte:head><title>Projects · Tail</title></svelte:head>

<PageHeader title="Projects">
  {#snippet actions()}
    <Button href="/projects/new">New project</Button>
  {/snippet}
</PageHeader>

{#if data.projects.length === 0}
  <Card.Root>
    <Card.Content>
      <p class="text-foreground-muted">No projects yet. Create one to start tracking issues.</p>
    </Card.Content>
  </Card.Root>
{:else}
  <ul class="grid gap-3 sm:grid-cols-2">
    {#each data.projects as project (project.id)}
      <li>
        <a href="/projects/{project.key}" class="block">
          <Card.Root>
            <Card.Header>
              <h2 class="font-semibold">{project.name}</h2>
              <p class="text-foreground-muted">{project.key} · {project.role}</p>
            </Card.Header>
            {#if project.description}
              <Card.Content><p class="text-foreground-muted">{project.description}</p></Card.Content>
            {/if}
          </Card.Root>
        </a>
      </li>
    {/each}
  </ul>
{/if}
