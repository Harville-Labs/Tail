<script lang="ts">
import CircleUser from "@lucide/svelte/icons/circle-user";
import FolderKanban from "@lucide/svelte/icons/folder-kanban";
import Inbox from "@lucide/svelte/icons/inbox";
import Plus from "@lucide/svelte/icons/plus";
import Search from "@lucide/svelte/icons/search";
import { Sidebar, Tooltip } from "@sivir-ui/svelte";
import type { ProjectRole } from "@tail/domain";
import { type Snippet, tick } from "svelte";
import { allowed } from "#lib/access.ts";
import { pageWidth } from "#lib/page-width.ts";
import { matchShortcut, type ShortcutAction } from "#lib/shortcuts.ts";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import NewIssueDialog from "./NewIssueDialog.svelte";
import ProjectAvatar from "./ProjectAvatar.svelte";
import ShortcutsDialog from "./ShortcutsDialog.svelte";
import UserMenu from "./UserMenu.svelte";

type Project = { key: string; name: string; role: ProjectRole | null };

let {
  user,
  projects,
  unread,
  children,
}: {
  user: { id: string; name: string; email: string; isAdmin: boolean };
  projects: Project[];
  unread: number;
  children: Snippet;
} = $props();

const ACTIVE_ITEM =
  "data-[active]:bg-accent-tint data-[active]:text-primary data-[active]:[&>svg]:text-primary";

let helpOpen = $state(false);
let newIssueOpen = $state(false);
let pending: string | null = null;

const currentKey = $derived(page.params.key ?? null);
const creatable = $derived(projects.filter((p) => allowed(p.role, "issue.create")));
const path = $derived(page.url.pathname);
const newIssueBlocked = $derived(
  creatable.length > 0
    ? null
    : projects.length === 0
    ? "Create or join a project to file issues"
    : "Your role in your projects can’t create issues",
);
const searchBlocked = $derived(projects.length === 0 ? "Create or join a project to search" : null);

async function focusSearch() {
  let field = document.querySelector<HTMLInputElement>("[data-search]");
  const key = currentKey ?? projects[0]?.key;
  if (!field && key) {
    await goto(`/projects/${key}`);
    await tick();
    field = document.querySelector<HTMLInputElement>("[data-search]");
  }
  field?.focus();
  field?.select();
}

function run(action: ShortcutAction) {
  const key = currentKey;
  switch (action) {
    case "new-issue":
      if (creatable.length) newIssueOpen = true;
      return;
    case "search":
      void focusSearch();
      return;
    case "help":
      helpOpen = true;
      return;
    case "inbox":
      void goto("/inbox");
      return;
    case "my-issues":
      void goto("/my-issues");
      return;
    case "list":
      if (key) void goto(`/projects/${key}`);
      return;
    case "board":
      if (key) void goto(`/projects/${key}/board`);
      return;
    case "triage":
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
            <Sidebar.ItemButton
              href="/inbox"
              active={path === "/inbox"}
              aria-current={path === "/inbox" ? "page" : undefined}
              class={ACTIVE_ITEM}
            >
              <Inbox size={16} aria-hidden="true" />
              <Sidebar.ItemLabel>Inbox</Sidebar.ItemLabel>
            </Sidebar.ItemButton>
            {#if unread > 0}
              <Sidebar.ItemBadge data-unread class="font-semibold text-primary">
                {unread > 99 ? "99+" : unread}<span class="sr-only"> unread</span>
              </Sidebar.ItemBadge>
            {/if}
          </Sidebar.Item>
          <Sidebar.Item>
            <Sidebar.ItemButton
              href="/my-issues"
              active={path.startsWith("/my-issues")}
              aria-current={path.startsWith("/my-issues") ? "page" : undefined}
              class={ACTIVE_ITEM}
            >
              <CircleUser size={16} aria-hidden="true" />
              <Sidebar.ItemLabel>My issues</Sidebar.ItemLabel>
            </Sidebar.ItemButton>
          </Sidebar.Item>
          {#each [{ action: "new-issue" as const, label: "New issue", key: "C", icon: Plus, blocked: newIssueBlocked }, { action: "search" as const, label: "Search", key: "/", icon: Search, blocked: searchBlocked }] as item (item.action)}
            <Sidebar.Item>
              {#if item.blocked}
                <Tooltip.Root placement="right">
                  <Tooltip.Trigger class="w-full">
                    <Sidebar.ItemButton aria-disabled="true" aria-describedby="why-{item.action}">
                      <item.icon size={16} aria-hidden="true" />
                      <Sidebar.ItemLabel>{item.label}</Sidebar.ItemLabel>
                      <kbd class="ml-auto">{item.key}</kbd>
                    </Sidebar.ItemButton>
                  </Tooltip.Trigger>
                  <Tooltip.Content>{item.blocked}</Tooltip.Content>
                </Tooltip.Root>
                <span id="why-{item.action}" class="sr-only">{item.blocked}</span>
              {:else}
                <Sidebar.ItemButton onclick={() => run(item.action)}>
                  <item.icon size={16} aria-hidden="true" />
                  <Sidebar.ItemLabel>{item.label}</Sidebar.ItemLabel>
                  <kbd class="ml-auto">{item.key}</kbd>
                </Sidebar.ItemButton>
              {/if}
            </Sidebar.Item>
          {/each}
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
                  aria-current={project.key === currentKey ? "page" : undefined}
                  class={ACTIVE_ITEM}
                >
                  <ProjectAvatar name={project.name} />
                  <Sidebar.ItemLabel>{project.name}</Sidebar.ItemLabel>
                </Sidebar.ItemButton>
              </Sidebar.Item>
            {/each}
            <Sidebar.Item>
              <Sidebar.ItemButton
                href="/projects"
                active={path === "/projects"}
                class={ACTIVE_ITEM}
              >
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
    <div
      id="main"
      tabindex="-1"
      class="mx-auto w-full min-w-0 px-4 py-6 outline-none md:px-8 md:py-8 {pageWidth(
        page.route.id,
      ) === 'full'
        ? 'max-w-none'
        : 'max-w-6xl'}"
    >
      {@render children()}
    </div>
  </Sidebar.Inset>
</Sidebar.Root>

<ShortcutsDialog bind:open={helpOpen} />
<NewIssueDialog bind:open={newIssueOpen} projects={creatable} defaultKey={currentKey} />
