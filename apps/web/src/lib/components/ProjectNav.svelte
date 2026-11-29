<script lang="ts">
import type { ProjectRole } from '@tail/domain';
import { allowed } from '#lib/access.ts';
import { page } from '$app/state';
import ProjectAvatar from './ProjectAvatar.svelte';
import TabNav from './TabNav.svelte';

let { project }: { project: { key: string; name: string; role: ProjectRole | null } } = $props();

const base = $derived(`/projects/${project.key}`);
const path = $derived(page.url.pathname);
const tabs = $derived([
  { href: base, label: 'Issues', active: path === base || path.startsWith(`${base}/issues`) },
  { href: `${base}/board`, label: 'Board', active: path === `${base}/board` },
  { href: `${base}/triage`, label: 'Triage', active: path === `${base}/triage` },
  ...(allowed(project.role, 'label.manage')
    ? [{ href: `${base}/settings`, label: 'Settings', active: path.startsWith(`${base}/settings`) }]
    : []),
]);
</script>

<div class="mb-6 flex flex-col gap-3">
  <p class="flex min-w-0 items-center gap-2">
    <ProjectAvatar name={project.name} />
    <span class="truncate font-medium">{project.name}</span>
  </p>
  <TabNav label="Project" {tabs} />
</div>
