<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import { tick } from "svelte";
import IssueForm from "./IssueForm.svelte";

let {
  title,
  issueKey,
  version,
  editable,
}: { title: string; issueKey: string; version: number; editable: boolean } = $props();

let editing = $state(false);
let field: HTMLInputElement | undefined = $state();
let draft = $state({ title: "", version: 0 });

async function edit() {
  draft = { title, version };
  editing = true;
  await tick();
  field?.select();
}
</script>

{#if editing}
  <IssueForm
    version={draft.version}
    class="flex flex-wrap items-center gap-2"
    onsaved={() => (editing = false)}
    onconflict={() => (draft.version = version)}
  >
    <div class="min-w-0 flex-1 basis-64">
      <Input
        bind:element={field}
        name="title"
        aria-label="Title"
        value={draft.title}
        required
        maxlength={256}
        onkeydown={(e) => {
          if (e.key === "Escape") editing = false;
        }}
      />
    </div>
    <Button type="submit" size="sm">Save</Button>
    <Button type="button" size="sm" variant="ghost" onclick={() => (editing = false)}>
      Cancel
    </Button>
  </IssueForm>
{:else}
  <div class="flex items-start gap-2">
    <h1 class="min-w-0 flex-1 text-title font-semibold [overflow-wrap:anywhere]">
      <span class="sr-only">{issueKey}</span>{title}
    </h1>
    {#if editable}
      <Button size="sm" variant="ghost" onclick={edit} aria-label="Edit title">Edit</Button>
    {/if}
  </div>
{/if}
