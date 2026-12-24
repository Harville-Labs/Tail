<script lang="ts">
import { Attachment, toast } from "@sivir-ui/svelte";
import type { Snippet } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { ATTACHMENT_ACCEPT, insertOnOwnLine, uploadAttachment } from "#lib/attachment-upload.ts";
import { page } from "$app/state";

let { projectKey, children }: { projectKey: string; children: Snippet } = $props();

let files = $state<File[]>([]);
const failures = new SvelteMap<File, string>();
const started = new WeakSet<File>();
let root = $state<HTMLDivElement>();

function insert(markdown: string) {
  const field = root?.querySelector("textarea");
  if (!field) return;
  const next = insertOnOwnLine(field.value, field.selectionStart, field.selectionEnd, markdown);
  field.value = next.text;
  field.setSelectionRange(next.cursor, next.cursor);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

async function send(file: File) {
  try {
    insert((await uploadAttachment(projectKey, file)).markdown);
    files = files.filter((f) => f !== file);
  } catch (caught) {
    failures.set(file, caught instanceof Error ? caught.message : "The upload failed.");
  }
}

$effect(() => {
  for (const file of files) {
    if (started.has(file)) continue;
    started.add(file);
    void send(file);
  }
});
</script>

<div bind:this={root}>
  <Attachment.Root
    bind:files
    accept={ATTACHMENT_ACCEPT}
    maxSize={page.data.attachmentMaxBytes}
    onReject={(rejections) => {
      for (const r of rejections)
        toast.error(`${r.file.name} was not attached`, { description: r.reason });
    }}
    class="flex flex-col gap-2"
  >
    {@render children()}
    {#if files.length}
      <Attachment.List label="Uploads">
        {#snippet children(file)}
          <Attachment.Item
            {file}
            status={failures.has(file) ? "error" : "uploading"}
            error={failures.get(file)}
            onRemove={() => {
              files = files.filter((f) => f !== file);
              failures.delete(file);
            }}
          />
        {/snippet}
      </Attachment.List>
    {/if}
    <div><Attachment.Trigger size="sm">Attach files</Attachment.Trigger></div>
  </Attachment.Root>
</div>
