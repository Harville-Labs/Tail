<script lang="ts">
import { Button } from '@sivir-ui/svelte';
import type { IssueTemplate } from '@tail/domain';
import FormError from '#lib/components/FormError.svelte';
import NewIssueFields from '#lib/components/NewIssueFields.svelte';
import TemplateChoice from '#lib/components/TemplateChoice.svelte';
import { draftFor, templateById } from '#lib/new-issue.ts';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();

const returned = $derived(form?.values ?? null);
let picked = $state<IssueTemplate | null>(null);
let choosing = $state(true);
$effect.pre(() => {
  if (!returned) return;
  picked = data.templates.find((t) => t.id === returned.templateId) ?? null;
  choosing = false;
});

const draft = $derived({
  ...draftFor(picked, data.statuses),
  ...(returned && { title: returned.title, body: returned.body }),
});
const step = $derived(data.templates.length > 0 && choosing ? 'choose' : 'write');

let templateId = $derived(picked?.id ?? '');

function choose() {
  picked = templateById(data.templates, templateId);
  choosing = false;
}
</script>

<svelte:head><title>New issue · {data.project.name} · Tail</title></svelte:head>

<h1 class="mb-4 text-title font-semibold">New issue</h1>
{#if step === 'choose'}
  <div class="flex max-w-2xl flex-col gap-4">
    <TemplateChoice templates={data.templates} bind:value={templateId} oncontinue={choose} />
    <div><Button type="button" onclick={choose}>Continue</Button></div>
  </div>
{:else}
  <form method="POST" class="flex max-w-2xl flex-col gap-4">
    <FormError message={form?.message} />
    {#key draft.templateId}
      <NewIssueFields
        {draft}
        projectKey={data.project.key}
        labels={data.labels}
        statuses={data.statuses}
        canTriage={data.canTriage}
        repositories={data.repositories}
        templateName={picked?.name ?? null}
        onchangetemplate={data.templates.length > 0 ? () => (choosing = true) : undefined}
      />
    {/key}
    <div><Button type="submit">Create issue</Button></div>
  </form>
{/if}
