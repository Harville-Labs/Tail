<script lang="ts">
import { Checkbox } from '@sivir-ui/svelte';

let {
  label,
  name,
  checked = $bindable(false),
}: { label: string; name: string; checked?: boolean } = $props();
</script>

<Checkbox {label} bind:checked />
<input type="hidden" {name} value={checked ? 'on' : ''} />
