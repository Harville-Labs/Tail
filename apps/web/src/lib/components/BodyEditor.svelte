<script lang="ts">
import { Button, Markdown, Textarea } from '@sivir-ui/svelte';
import IssueForm from './IssueForm.svelte';

let { body, version, editable }: { body: string; version: number; editable: boolean } = $props();

let editing = $state(false);
</script>

{#if editing}
  <IssueForm {version} class="flex flex-col gap-3" onsaved={() => (editing = false)}>
    <Textarea
      name="body"
      label="Description"
      value={body}
      rows={10}
      autoresize
      description="Markdown is supported. Raw HTML is shown as text."
      onkeydown={(e) => {
        if (e.key === 'Escape') editing = false;
      }}
    />
    <div class="flex gap-2">
      <Button type="submit" size="sm">Save description</Button>
      <Button type="button" size="sm" variant="ghost" onclick={() => (editing = false)}>Cancel</Button>
    </div>
  </IssueForm>
{:else}
  <div class="group relative">
    {#if body}
      <Markdown content={body} />
    {:else}
      <p class="text-foreground-muted">No description.</p>
    {/if}
    {#if editable}
      <div class="mt-3">
        <Button size="sm" variant="ghost" onclick={() => (editing = true)}>
          {body ? 'Edit description' : 'Add a description'}
        </Button>
      </div>
    {/if}
  </div>
{/if}
