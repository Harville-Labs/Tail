<script lang="ts">
import type { Snippet } from 'svelte';
import ProjectNav from '#lib/components/ProjectNav.svelte';
import type { LayoutData } from './$types';

let { data, children }: { data: LayoutData; children: Snippet } = $props();
</script>

<ProjectNav project={data.project} watching={data.watching} cycles={data.cycleSettings.enabled} />
{@render children()}
