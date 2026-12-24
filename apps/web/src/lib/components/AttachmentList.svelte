<script lang="ts">
import Paperclip from "@lucide/svelte/icons/paperclip";

type Shown = {
  id: string;
  url: string;
  filename: string;
  kind: "image" | "video" | "file";
  sizeBytes: number;
};

let { attachments }: { attachments: Shown[] } = $props();

const shown = $derived(attachments.filter((a) => a.kind !== "image"));

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
</script>

{#if shown.length}
  <ul class="mt-3 flex flex-col gap-3" aria-label="Attachments">
    {#each shown as a (a.id)}
      <li class="flex flex-col gap-1.5">
        {#if a.kind === "video"}
          <video
            controls
            preload="metadata"
            src={a.url}
            class="max-h-96 max-w-full rounded-[var(--radius-md)] bg-black"
          >
            <track kind="captions" />
          </video>
        {/if}
        <a
          href={a.url}
          download={a.filename}
          class="inline-flex items-center gap-1.5 text-foreground-muted underline-offset-2 hover:underline"
        >
          <Paperclip size={14} aria-hidden="true" />
          <span class="truncate">{a.filename}</span>
          <span>· {size(a.sizeBytes)}</span>
        </a>
      </li>
    {/each}
  </ul>
{/if}
