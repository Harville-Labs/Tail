<script lang="ts">
import type { Snippet } from 'svelte';
import TabNav from '#lib/components/TabNav.svelte';
import { page } from '$app/state';

let { children }: { children: Snippet } = $props();
const tabs = $derived([
  { href: '/admin', label: 'Users', active: page.url.pathname === '/admin' },
  { href: '/admin/sign-in', label: 'Sign-in', active: page.url.pathname === '/admin/sign-in' },
]);
</script>

<div class="mb-6 flex flex-col gap-3">
  <p class="font-medium">Instance admin</p>
  <TabNav label="Instance admin" {tabs} />
</div>
{@render children()}
