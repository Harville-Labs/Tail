<script lang="ts">
import FolderKanban from '@lucide/svelte/icons/folder-kanban';
import Plus from '@lucide/svelte/icons/plus';
import Search from '@lucide/svelte/icons/search';
import { Sidebar } from '@sivir-ui/svelte';
import type { ProjectRole } from '@tail/domain';
import { type Snippet, tick } from 'svelte';
import { allowed } from '#lib/access.ts';
import { matchShortcut, type ShortcutAction } from '#lib/shortcuts.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import NewIssueDialog from './NewIssueDialog.svelte';
import ProjectAvatar from './ProjectAvatar.svelte';
import ShortcutsDialog from './ShortcutsDialog.svelte';
import UserMenu from './UserMenu.svelte';

type Project = { key: string; name: string; role: ProjectRole | null };

let {
  user,
  projects,
  children,
}: {
  user: { id: string; name: string; email: string; isAdmin: boolean };
  projects: Project[];
  children: Snippet;
} = $props();

const ACTIVE_ITEM =
  'data-[active]:bg-accent-tint data-[active]:text-primary data-[active]:[&>svg]:text-primary';

let helpOpen = $state(false);
let newIssueOpen = $state(false);
let pending: string | null = null;

const currentKey = $derived(page.params.key ?? null);
const creatable = $derived(projects.filter((p) => allowed(p.role, 'issue.create')));
const path = $derived(page.url.pathname);

async function focusSearch() {
  let field = document.querySelector<HTMLInputElement>('[data-search]');
  const key = currentKey ?? projects[0]?.key;
  if (!field && key) {
    await goto(`/projects/${key}`);
    await tick();
    field = document.querySelector<HTMLInputElement>('[data-search]');
  }
  field?.focus();
  field?.select();
}

function run(action: ShortcutAction) {
  const key = currentKey;
  switch (action) {
    case 'new-issue':
      if (creatable.length) newIssueOpen = true;
      return;
    case 'search':
      void focusSearch();
      return;
    case 'help':
      helpOpen = true;
      return;
    case 'list':
      if (key) void goto(`/projects/${key}`);
      return;
    case 'board':
      if (key) void goto(`/projects/${key}/board`);
      return;
    case 'triage':
      if (key) void goto(`/projects/${key}/triage`);
      return;
  }
}

function onkeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || helpOpen || newIssueOpen) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const { key, metaKey, ctrlKey, altKey } = event;
  const result = matchShortcut({ key, metaKey, ctrlKey, altKey, target }, pending);
  pending = result.pending;
  if (result.action) {
    event.preventDefault();
    run(result.action);
  }
}
</script>

<svelte:window {onkeydown} />

<Sidebar.Root variant="inset" class="min-h-dvh overflow-visible">
  <Sidebar.Panel aria-label="Main" class="sticky top-0 h-dvh">
    <Sidebar.Header>
      <div class="flex items-center gap-2 px-2 pt-1">
        <a href="/projects" class="text-header font-semibold">Tail</a>
      </div>
      <div class="mt-3 flex flex-col gap-1">
        <Sidebar.Menu>
          <Sidebar.Item>
            <Sidebar.ItemButton onclick={() => run('new-issue')} disabled={creatable.length === 0}>
              <Plus size={16} aria-hidden="true" />
              <Sidebar.ItemLabel>New issue</Sidebar.ItemLabel>
              <kbd class="ml-auto">C</kbd>
            </Sidebar.ItemButton>
          </Sidebar.Item>
          <Sidebar.Item>
            <Sidebar.ItemButton onclick={() => run('search')} disabled={projects.length === 0}>
              <Search size={16} aria-hidden="true" />
              <Sidebar.ItemLabel>Search</Sidebar.ItemLabel>
              <kbd class="ml-auto">/</kbd>
            </Sidebar.ItemButton>
          </Sidebar.Item>
        </Sidebar.Menu>
      </div>
    </Sidebar.Header>
    <Sidebar.Content>
      <Sidebar.Group>
        <Sidebar.GroupLabel>Projects</Sidebar.GroupLabel>
        <Sidebar.GroupContent>
          <Sidebar.Menu>
            {#each projects as project (project.key)}
              <Sidebar.Item>
                <Sidebar.ItemButton
                  href="/projects/{project.key}"
                  active={project.key === currentKey}
                  aria-current={project.key === currentKey ? 'page' : undefined}
                  class={ACTIVE_ITEM}
                >
                  <ProjectAvatar name={project.name} />
                  <Sidebar.ItemLabel>{project.name}</Sidebar.ItemLabel>
                </Sidebar.ItemButton>
              </Sidebar.Item>
            {/each}
            <Sidebar.Item>
              <Sidebar.ItemButton href="/projects" active={path === '/projects'} class={ACTIVE_ITEM}>
                <FolderKanban size={16} aria-hidden="true" />
                <Sidebar.ItemLabel>All projects</Sidebar.ItemLabel>
              </Sidebar.ItemButton>
            </Sidebar.Item>
          </Sidebar.Menu>
        </Sidebar.GroupContent>
      </Sidebar.Group>
    </Sidebar.Content>
    <Sidebar.Footer>
      <UserMenu {user} onshortcuts={() => (helpOpen = true)} />
    </Sidebar.Footer>
  </Sidebar.Panel>
  <Sidebar.Inset>
    <div class="flex items-center gap-2 px-4 pt-3 md:hidden">
      <Sidebar.Trigger aria-label="Open navigation" />
      <a href="/projects" class="font-semibold">Tail</a>
    </div>
    <div id="main" tabindex="-1" class="mx-auto w-full max-w-6xl min-w-0 px-4 py-6 outline-none md:px-8 md:py-8">
      {@render children()}
    </div>
  </Sidebar.Inset>
</Sidebar.Root>

<ShortcutsDialog bind:open={helpOpen} />
<NewIssueDialog bind:open={newIssueOpen} projects={creatable} defaultKey={currentKey} />
