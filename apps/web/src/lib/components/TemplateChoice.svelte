<script lang="ts">
import { RadioGroup } from "@sivir-ui/svelte";
import type { IssueTemplate } from "@tail/domain";

let {
  templates,
  value = $bindable(""),
  oncontinue,
}: {
  templates: readonly IssueTemplate[];
  /** The chosen template's id, or '' for a blank issue. */
  value?: string;
  /** Enter on a choice; the caller places its own Continue button. */
  oncontinue: () => void;
} = $props();

function onkeydown(event: KeyboardEvent) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  oncontinue();
}
</script>

<fieldset class="flex flex-col gap-3">
  <legend class="mb-3 font-medium">Start from</legend>
  <RadioGroup.Root bind:value name="template-choice">
    <RadioGroup.Item
      value=""
      label="Blank issue"
      description="Start with an empty title and description."
      {onkeydown}
    />
    {#each templates as template (template.id)}
      <RadioGroup.Item
        value={template.id}
        label={template.name}
        description={template.description || undefined}
        {onkeydown}
      />
    {/each}
  </RadioGroup.Root>
</fieldset>
