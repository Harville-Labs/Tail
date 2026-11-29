<script lang="ts">
import type { Snippet } from 'svelte';
import TabNav from '#lib/components/TabNav.svelte';
import { page } from '$app/state';
import type { LayoutData } from './$types';

let { data, children }: { data: LayoutData; children: Snippet } = $props();
const base = $derived(`/projects/${data.project.key}/settings`);
const tabs = $derived(
  [
    ['', 'General'],
    ['/members', 'Members and roles'],
    ['/labels', 'Labels'],
    ['/statuses', 'Statuses'],
    ['/cycles', 'Cycles'],
    ['/templates', 'Templates'],
    ['/intake', 'Intake keys'],
    ['/integrations', 'Integrations'],
    ['/notifications', 'Notifications'],
  ].map(([suffix, label]) => ({
    href: `${base}${suffix}`,
    label: label ?? '',
    active: suffix ? page.url.pathname.startsWith(`${base}${suffix}`) : page.url.pathname === base,
  })),
);
</script>

<div class="grid gap-6 md:grid-cols-[12rem_minmax(0,1fr)]">
  <TabNav label="Settings" {tabs} vertical />
  <div class="min-w-0">{@render children()}</div>
</div>
