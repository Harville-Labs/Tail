<script lang="ts">
import { Button, Markdown, Textarea } from "@sivir-ui/svelte";
import type { ComponentProps } from "svelte";
import AttachmentDropzone from "./AttachmentDropzone.svelte";
import AttachmentList from "./AttachmentList.svelte";
import IssueForm from "./IssueForm.svelte";

let {
  body,
  version,
  editable,
  projectKey,
  attachments,
}: {
  body: string;
  version: number;
  editable: boolean;
  projectKey: string;
  attachments: ComponentProps<typeof AttachmentList>["attachments"];
} = $props();

let editing = $state(false);
let draft = $state({ body: "", version: 0 });

function edit() {
  draft = { body, version };
  editing = true;
}
</script>

{#if editing}
  <IssueForm
    version={draft.version}
    class="flex flex-col gap-3"
    onsaved={() => (editing = false)}
    onconflict={() => (draft.version = version)}
  >
    <AttachmentDropzone {projectKey}>
      <Textarea
        name="body"
        label="Description"
        value={draft.body}
        rows={10}
        autoresize
        description="Markdown is supported. Raw HTML is shown as text."
        onkeydown={(e) => {
          if (e.key === "Escape") editing = false;
        }}
      />
    </AttachmentDropzone>
    <div class="flex gap-2">
      <Button type="submit" size="sm">Save description</Button>
      <Button type="button" size="sm" variant="ghost" onclick={() => (editing = false)}>
        Cancel
      </Button>
    </div>
  </IssueForm>
{:else}
  <div class="group relative">
    {#if body}
      <Markdown content={body} />
    {:else}
      <p class="text-foreground-muted">No description.</p>
    {/if}
    <AttachmentList {attachments} />
    {#if editable}
      <div class="mt-3">
        <Button size="sm" variant="ghost" onclick={edit}>
          {body ? "Edit description" : "Add a description"}
        </Button>
      </div>
    {/if}
  </div>
{/if}
