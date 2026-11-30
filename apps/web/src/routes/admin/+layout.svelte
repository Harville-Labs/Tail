<script lang="ts">
import { Button } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';
import TabNav from '#lib/components/TabNav.svelte';
import { page } from '$app/state';

let { children }: { children: Snippet } = $props();
const tabs = $derived([
  {
    href: '/admin',
    label: 'Users',
    active: page.url.pathname === '/admin' || page.url.pathname.startsWith('/admin/users/'),
  },
  { href: '/admin/sign-in', label: 'Sign-in', active: page.url.pathname === '/admin/sign-in' },
  { href: '/admin/github', label: 'GitHub App', active: page.url.pathname === '/admin/github' },
]);
</script>

<div class="mb-6 flex flex-col gap-3">
  <div class="flex items-center justify-between gap-4">
    <p class="font-medium">Instance admin</p>
    <Button href="/setup" variant="ghost" size="sm">Open first-run setup</Button>
  </div>
  <TabNav label="Instance admin" {tabs} />
</div>
{@render children()}
