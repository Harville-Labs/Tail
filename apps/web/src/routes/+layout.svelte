<script lang="ts">
import '../app.css';
import { Button } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import type { LayoutData } from './$types';

let { data, children }: { data: LayoutData; children: Snippet } = $props();
</script>

<a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:p-2">Skip to content</a>
<header class="border-b border-border bg-card">
  <nav class="mx-auto flex max-w-5xl items-center gap-4 px-4 py-3" aria-label="Main">
    <a href={data.user ? '/projects' : '/'} class="font-semibold">Tail</a>
    {#if data.user}
      <a href="/projects" class="text-foreground-muted hover:text-foreground">Projects</a>
      <span class="ml-auto text-foreground-muted">{data.user.name}</span>
      <form method="POST" action="/sign-out">
        <Button type="submit" variant="ghost" size="sm">Sign out</Button>
      </form>
    {:else}
      <span class="ml-auto"></span>
      <a href="/sign-in" class="text-foreground-muted hover:text-foreground">Sign in</a>
    {/if}
  </nav>
</header>
<main id="main" class="mx-auto max-w-5xl px-4 py-8">
  {@render children()}
</main>
