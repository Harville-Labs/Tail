<script lang="ts">
import type { ProjectRole } from "@tail/domain";
import { allowed } from "#lib/access.ts";
import { page } from "$app/state";
import AutoSubmitSwitch from "./AutoSubmitSwitch.svelte";
import ProjectAvatar from "./ProjectAvatar.svelte";
import TabNav from "./TabNav.svelte";

let {
  project,
  watching,
  cycles = false,
}: {
  project: { key: string; name: string; role: ProjectRole | null };
  watching: boolean;
  cycles?: boolean;
} = $props();

const base = $derived(`/projects/${project.key}`);
const path = $derived(page.url.pathname);
const tabs = $derived([
  { href: base, label: "Issues", active: path === base || path.startsWith(`${base}/issues`) },
  { href: `${base}/board`, label: "Board", active: path === `${base}/board` },
  { href: `${base}/triage`, label: "Triage", active: path === `${base}/triage` },
  {
    href: `${base}/milestones`,
    label: "Milestones",
    active: path.startsWith(`${base}/milestones`),
  },
  ...(cycles
    ? [{ href: `${base}/cycles`, label: "Cycles", active: path.startsWith(`${base}/cycles`) }]
    : []),
  { href: `${base}/reports`, label: "Reports", active: path.startsWith(`${base}/reports`) },
  ...(allowed(project.role, "label.manage")
    ? [{ href: `${base}/settings`, label: "Settings", active: path.startsWith(`${base}/settings`) }]
    : []),
]);
</script>

<div class="mb-6 flex flex-col gap-3">
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
    <p class="flex min-w-0 flex-1 items-center gap-2">
      <ProjectAvatar name={project.name} />
      <span class="truncate font-medium">{project.name}</span>
    </p>
    <AutoSubmitSwitch
      action="{base}/watch"
      name="watching"
      label="Watch project"
      checked={watching}
      showLabel
    >
      {#snippet fields()}<input type="hidden" name="back" value={path} />{/snippet}
    </AutoSubmitSwitch>
  </div>
  <TabNav label="Project" {tabs} />
</div>
