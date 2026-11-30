<script lang="ts">
import { Label } from '@sivir-ui/svelte';
import OptionSelect from './OptionSelect.svelte';

let {
  label,
  name,
  options,
  value = $bindable(),
}: {
  label: string;
  name: string;
  options: readonly { value: string; label: string }[];
  value: string;
} = $props();
</script>

<div class="flex min-w-0 flex-col gap-1.5">
  <Label>{label}</Label>
  <OptionSelect {label} {options} bind:value />
  <input type="hidden" {name} {value} />
</div>
