<script lang="ts">
import { Button, Input, Popover } from '@sivir-ui/svelte';

let {
  label,
  type,
  clearLabel,
  onset,
}: {
  label: string;
  type: 'date' | 'number';
  clearLabel: string;
  /** Called with the entered value, or null to clear the field. */
  onset: (value: string | null) => void;
} = $props();

let open = $state(false);
let value = $state('');

function set(next: string | null) {
  open = false;
  value = '';
  onset(next);
}
</script>

<Popover.Root bind:open placement="top">
  <Popover.Trigger variant="ghost" size="sm">{label}</Popover.Trigger>
  <Popover.Content surfaceClass="flex flex-col gap-2 p-3">
    <form
      class="flex items-center gap-2"
      onsubmit={(e) => {
        e.preventDefault();
        if (value) set(value);
      }}
    >
      <Input aria-label={label} {type} min={type === 'number' ? 0 : undefined} bind:value />
      <Button type="submit" size="sm" disabled={!value}>Set</Button>
    </form>
    <Button variant="ghost" size="sm" onclick={() => set(null)}>{clearLabel}</Button>
  </Popover.Content>
</Popover.Root>
