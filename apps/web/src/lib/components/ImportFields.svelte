<script lang="ts">
import { Input } from "@sivir-ui/svelte";
import FormCheckbox from "#lib/components/FormCheckbox.svelte";
import FormSelect from "#lib/components/FormSelect.svelte";
import { IMPORT_SCOPE_OPTIONS } from "#lib/integrations.ts";

let importScope = $state("open");
</script>

<FormSelect
  label="Import"
  name="importScope"
  options={IMPORT_SCOPE_OPTIONS}
  bind:value={importScope}
/>
{#if importScope === "since"}
  <Input label="Updated since" name="importSince" type="date" required />
{/if}
<FormCheckbox label="Selected by default for new issues" name="pushNewIssues" />
