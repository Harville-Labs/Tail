<script lang="ts">
import { Modal } from "@sivir-ui/svelte";
import { SHORTCUT_GROUPS } from "#lib/shortcuts.ts";

let { open = $bindable(false) }: { open: boolean } = $props();
const keyLabel = (key: string) => (key.length === 1 ? key.toUpperCase() : key);
</script>

<Modal.Root bind:open orientation="vertical">
  <Modal.Content
    size="xl"
    class="max-md:h-[calc(var(--sivir-viewport-height)-var(--overlay-gutter))] md:!max-w-3xl"
    surfaceClass="!overflow-hidden"
  >
    <Modal.Header>
      <Modal.Title>Keyboard shortcuts</Modal.Title>
      <Modal.Description>
        Shortcuts work anywhere except while you type in a field.
      </Modal.Description>
    </Modal.Header>
    <Modal.Body class="-mx-5 -mb-5 min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">
      <div class="grid gap-x-10 gap-y-6 md:grid-cols-2">
        {#each SHORTCUT_GROUPS as group (group.title)}
          <section aria-labelledby="shortcuts-{group.title}" class="flex flex-col gap-1">
            <h3 id="shortcuts-{group.title}" class="mb-1 text-sm font-medium text-foreground-muted">
              {group.title}
            </h3>
            <dl class="flex flex-col">
              {#each group.shortcuts as shortcut (shortcut.label)}
                <div class="flex items-center justify-between gap-4 py-1">
                  <dt class="min-w-0">{shortcut.label}</dt>
                  <dd class="flex shrink-0 items-center gap-1 text-xs text-foreground-muted">
                    {#each shortcut.keys as key, i (i)}
                      {#if i > 0 && shortcut.keys[0] !== "Shift"}<span>then</span>{/if}<kbd>
                        {keyLabel(key)}
                      </kbd>
                    {/each}
                  </dd>
                </div>
              {/each}
            </dl>
          </section>
        {/each}
      </div>
    </Modal.Body>
  </Modal.Content>
</Modal.Root>
