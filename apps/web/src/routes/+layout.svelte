<script lang="ts">
import '../app.css';
import { Toaster } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import { BACK_STORAGE_KEY, isListPage } from '#lib/back-to-list.ts';
import AppShell from '#lib/components/AppShell.svelte';
import LiveUpdates from '#lib/components/LiveUpdates.svelte';
import { afterNavigate } from '$app/navigation';
import type { LayoutData } from './$types';

let { data, children }: { data: LayoutData; children: Snippet } = $props();

afterNavigate(({ to }) => {
  if (to && isListPage(to.url.pathname)) {
    sessionStorage.setItem(BACK_STORAGE_KEY, to.url.pathname + to.url.search);
  }
});
</script>

<a
  href="#main"
  class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:p-2"
>
  Skip to content
</a>
{#if data.user}
  <LiveUpdates />
  <AppShell user={data.user} projects={data.projects} unread={data.unread}>
    {@render children()}
  </AppShell>
{:else}
  <main id="main" class="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
    <p class="mb-6 text-center text-header font-semibold">Tail</p>
    {@render children()}
  </main>
{/if}
<Toaster />
