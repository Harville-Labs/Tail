<script lang="ts">
import { Button, RadioGroup } from '@sivir-ui/svelte';
import type { IssueTemplate } from '@tail/domain';

let {
  templates,
  selected = '',
  onchoose,
}: {
  templates: readonly IssueTemplate[];
  selected?: string;
  onchoose: (template: IssueTemplate | null) => void;
} = $props();

let value = $state('');
$effect.pre(() => {
  value = selected;
});

function choose() {
  onchoose(templates.find((t) => t.id === value) ?? null);
}

function onkeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  choose();
}
</script>

<div class="flex flex-col gap-4">
  <fieldset class="flex flex-col gap-3">
  <legend class="mb-3 font-medium">Start from</legend>
  <RadioGroup.Root bind:value name="template-choice">
    <RadioGroup.Item value="" label="Blank issue" description="Start with an empty title and description." {onkeydown} />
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
  <div><Button type="button" onclick={choose}>Continue</Button></div>
</div>
