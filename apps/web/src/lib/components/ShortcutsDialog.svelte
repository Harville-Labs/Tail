<script lang="ts">
import { Modal } from '@sivir-ui/svelte';
import { INBOX_SHORTCUTS } from '#lib/inbox.ts';
import { ISSUE_SHORTCUTS, LIST_SHORTCUTS, SHORTCUTS } from '#lib/shortcuts.ts';

let { open = $bindable(false) }: { open: boolean } = $props();
const BOARD = [
  { keys: ['Shift', '←'], label: 'Move the focused card one column left' },
  { keys: ['Shift', '→'], label: 'Move the focused card one column right' },
];
</script>

<Modal.Root bind:open orientation="vertical">
  <Modal.Content size="sm">
    <Modal.Header>
      <Modal.Title>Keyboard shortcuts</Modal.Title>
      <Modal.Description>Shortcuts work anywhere except while you type in a field.</Modal.Description>
    </Modal.Header>
    <Modal.Body>
      <dl class="flex flex-col gap-2.5">
        {#each [...SHORTCUTS, ...ISSUE_SHORTCUTS, ...LIST_SHORTCUTS, ...INBOX_SHORTCUTS, ...BOARD] as shortcut (shortcut.label)}
          <div class="flex items-center justify-between gap-4">
            <dt>{shortcut.label}</dt>
            <dd class="flex shrink-0 gap-1">
              {#each shortcut.keys as key, i (i)}<kbd>{key.toUpperCase()}</kbd>{/each}
            </dd>
          </div>
        {/each}
      </dl>
    </Modal.Body>
  </Modal.Content>
</Modal.Root>
