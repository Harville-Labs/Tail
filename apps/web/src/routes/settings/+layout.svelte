<script lang="ts">
import type { Snippet } from 'svelte';
import TabNav from '#lib/components/TabNav.svelte';
import { page } from '$app/state';

let { children }: { children: Snippet } = $props();
const tabs = $derived(
  [
    ['/settings/account', 'Linked accounts'],
    ['/settings/notifications', 'Notifications'],
    ['/settings/tokens', 'API tokens'],
  ].map(([href = '', label = '']) => ({ href, label, active: page.url.pathname === href })),
);
</script>

<div class="mb-6 flex flex-col gap-3">
  <p class="font-medium">Your settings</p>
  <TabNav label="Your settings" {tabs} />
</div>
{@render children()}
