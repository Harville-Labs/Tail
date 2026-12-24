<script lang="ts">
import Bookmark from "@lucide/svelte/icons/bookmark";
import ChevronDown from "@lucide/svelte/icons/chevron-down";
import { AlertDialog, Badge, Button, Checkbox, DropdownMenu, Input, Modal } from "@sivir-ui/svelte";
import { VIEW_PARAM, viewModified, viewSearch } from "@tail/domain";
import type { SavedView } from "@tail/server";
import { MENU_SCROLL } from "#lib/menu-class.ts";
import { submitAction } from "#lib/post-action.ts";
import { toastFailure } from "#lib/toast-failure.ts";
import { goto, invalidateAll } from "$app/navigation";
import { page } from "$app/state";
import FormError from "./FormError.svelte";

let {
  views,
  activeView,
  canShare,
}: {
  views: readonly SavedView[];
  activeView: SavedView | null;
  /** Whether the reader may share views here; false on My issues. */
  canShare: boolean;
} = $props();

const personal = $derived(views.filter((v) => !v.shared));
const shared = $derived(views.filter((v) => v.shared));

function currentQuery(): string {
  const params = new URLSearchParams(page.url.search);
  params.delete(VIEW_PARAM);
  return params.toString();
}

const modified = $derived(
  activeView !== null && viewModified(activeView.query, page.url.searchParams.toString()),
);

type Dialog = { mode: "save" | "rename"; name: string; shared: boolean };
let dialog = $state<Dialog | null>(null);
let dialogOpen = $state(false);
let message = $state("");
let saving = $state(false);
let confirmDelete = $state(false);
const formId = $props.id();

function openDialog(next: Dialog) {
  dialog = next;
  message = "";
  dialogOpen = true;
}

function open(view: SavedView) {
  void goto(`${page.url.pathname}${viewSearch(view)}`);
}

async function submitDialog(event: SubmitEvent) {
  event.preventDefault();
  if (!dialog) return;
  saving = true;
  const result =
    dialog.mode === "save"
      ? await submitAction("?/saveView", {
          name: dialog.name,
          query: currentQuery(),
          shared: String(dialog.shared),
        })
      : await submitAction("?/updateView", { id: activeView?.id ?? "", name: dialog.name });
  saving = false;
  if (result.type === "failure") {
    message = String(result.data?.message ?? "The view was not saved.");
    return;
  }
  if (toastFailure(result)) return;
  dialogOpen = false;
  const view = result.type === "success" ? (result.data?.view as SavedView | undefined) : undefined;
  if (view) await goto(`${page.url.pathname}${viewSearch(view)}`, { refreshAll: true });
}

async function updateFilters() {
  if (!activeView) return;
  const result = await submitAction("?/updateView", { id: activeView.id, query: currentQuery() });
  if (!toastFailure(result, "The view was not updated")) await invalidateAll();
}

async function remove() {
  if (!activeView) return;
  const result = await submitAction("?/deleteView", { id: activeView.id });
  confirmDelete = false;
  if (!toastFailure(result, "The view was not deleted")) {
    await goto(page.url.pathname, { refreshAll: true });
  }
}
</script>

<div class="flex min-w-0 flex-wrap items-center gap-2">
  <DropdownMenu.Root>
    <DropdownMenu.Trigger variant={activeView ? "secondary" : "ghost"} class="gap-1">
      <Bookmark size={14} aria-hidden="true" />
      Views
      <ChevronDown size={14} aria-hidden="true" />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content class={MENU_SCROLL}>
      {#if personal.length}
        <DropdownMenu.Label>Your views</DropdownMenu.Label>
        {#each personal as view (view.id)}
          <DropdownMenu.Item callback={() => open(view)} aria-current={view.id === activeView?.id}>
            {view.name}
          </DropdownMenu.Item>
        {/each}
      {/if}
      {#if shared.length}
        <DropdownMenu.Label>Shared with the project</DropdownMenu.Label>
        {#each shared as view (view.id)}
          <DropdownMenu.Item callback={() => open(view)} aria-current={view.id === activeView?.id}>
            {view.name}
          </DropdownMenu.Item>
        {/each}
      {/if}
      {#if views.length}<DropdownMenu.Separator />{/if}
      <DropdownMenu.Item callback={() => openDialog({ mode: "save", name: "", shared: false })}>
        Save view…
      </DropdownMenu.Item>
      {#if activeView?.canManage}
        <DropdownMenu.Item callback={updateFilters} disabled={!modified}>
          Update with current filters
        </DropdownMenu.Item>
        <DropdownMenu.Item
          callback={() =>
            openDialog({ mode: "rename", name: activeView?.name ?? "", shared: false })}
        >
          Rename…
        </DropdownMenu.Item>
        <DropdownMenu.Item callback={() => (confirmDelete = true)}>Delete view…</DropdownMenu.Item>
      {/if}
      <DropdownMenu.Separator />
      <DropdownMenu.Item callback={() => goto(page.url.pathname)}>
        Reset to no filters
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>

  {#if activeView}
    <h2 class="min-w-0 truncate font-medium" data-active-view>{activeView.name}</h2>
    {#if activeView.shared}<Badge variant="secondary">Shared</Badge>{/if}
    {#if modified}
      <Badge variant="outline">Modified</Badge>
      {#if activeView.canManage}
        <Button size="sm" variant="secondary" onclick={updateFilters}>Update</Button>
      {/if}
      <Button
        size="sm"
        variant="ghost"
        onclick={() =>
          openDialog({ mode: "save", name: `${activeView?.name} copy`, shared: false })}
      >
        Save as new
      </Button>
    {/if}
  {/if}
</div>

<Modal.Root bind:open={dialogOpen} orientation="vertical">
  <Modal.Content size="sm">
    {#if dialog}
      <form class="flex flex-col gap-4" id="view-dialog-{formId}" onsubmit={submitDialog}>
        <Modal.Header>
          <Modal.Title>{dialog.mode === "save" ? "Save view" : "Rename view"}</Modal.Title>
        </Modal.Header>
        <Modal.Body class="flex flex-col gap-4">
          <FormError {message} />
          <Input
            aria-label="View name"
            placeholder="View name"
            bind:value={dialog.name}
            maxlength={80}
            required
          />
          {#if dialog.mode === "save" && canShare}
            <Checkbox
              label="Share with everyone in the project"
              description="Members see it in their Views menu."
              bind:checked={dialog.shared}
            />
          {/if}
        </Modal.Body>
        <Modal.Footer class="justify-end">
          <Button type="button" variant="ghost" onclick={() => (dialogOpen = false)}>Cancel</Button>
          <Button type="submit" form="view-dialog-{formId}" loading={saving}>
            {dialog.mode === "save" ? "Save view" : "Rename"}
          </Button>
        </Modal.Footer>
      </form>
    {/if}
  </Modal.Content>
</Modal.Root>

<AlertDialog.Root error bind:open={confirmDelete}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>Delete the view “{activeView?.name}”?</AlertDialog.Title>
      <AlertDialog.Description>
        {activeView?.shared
          ? "It disappears for everyone in the project."
          : "Only the saved filters go; no issues change."}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Exit variant="ghost">Keep it</AlertDialog.Exit>
      <AlertDialog.Confirm onclick={remove}>Delete view</AlertDialog.Confirm>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
