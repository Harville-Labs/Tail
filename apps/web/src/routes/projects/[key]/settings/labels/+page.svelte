<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import ConfirmAction from "#lib/components/ConfirmAction.svelte";
import FormError from "#lib/components/FormError.svelte";
import LabelChip from "#lib/components/LabelChip.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import { toastFailure } from "#lib/toast-failure.ts";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
let editing = $state<string | null>(null);
let color = $state("#1e78e6");
</script>

<svelte:head><title>Labels · {data.project.name} · Tail</title></svelte:head>

<SettingsSection
  title="Labels"
  description="Labels sync to GitHub and GitLab with their color and description. Renaming or deleting a label here does the same in every connected repository, and the reverse."
>
  {#if data.labels.length === 0}
    <p class="text-foreground-muted">
      No labels yet. Add the first one below, such as bug, ui, or needs-repro.
    </p>
  {:else}
    <ul
      class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
    >
      {#each data.labels as label (label.id)}
        <li class="flex flex-wrap items-center gap-3 px-4 py-2.5">
          {#if editing === label.id}
            <form
              method="POST"
              action="?/update"
              class="flex flex-1 flex-wrap items-end gap-2"
              use:enhance={() =>
                async ({ result, update }) => {
                  if (!toastFailure(result, "Couldn't save the label")) editing = null;
                  await update({ reset: false });
                }}
            >
              <input type="hidden" name="id" value={label.id} />
              <input
                type="color"
                name="color"
                value={label.color}
                aria-label="Color"
                class="h-9 w-10 cursor-pointer rounded-md bg-transparent"
              />
              <div class="min-w-0 flex-1 basis-40">
                <Input name="name" aria-label="Name" value={label.name} required maxlength={50} />
              </div>
              <div class="min-w-0 flex-[2] basis-56">
                <Input
                  name="description"
                  aria-label="Description"
                  value={label.description}
                  maxlength={100}
                />
              </div>
              <Button type="submit" size="sm">Save</Button>
              <Button type="button" size="sm" variant="ghost" onclick={() => (editing = null)}>
                Cancel
              </Button>
            </form>
          {:else}
            <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              <LabelChip name={label.name} color={label.color} class="max-w-full" />
              {#if label.description}
                <span class="truncate text-sm text-foreground-muted">{label.description}</span>
              {/if}
            </div>
            <Button size="sm" variant="ghost" onclick={() => (editing = label.id)}>Edit</Button>
            <ConfirmAction
              action="?/remove"
              trigger="Delete"
              title="Delete the {label.name} label?"
              description="It comes off every issue in this project and is deleted in every connected repository. This can't be undone."
              confirm="Delete label"
            >
              {#snippet fields()}<input type="hidden" name="id" value={label.id} />{/snippet}
            </ConfirmAction>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</SettingsSection>

<SettingsSection title="New label">
  <form method="POST" action="?/create" class="flex max-w-lg flex-col gap-3" use:enhance>
    <FormError message={form?.message} />
    <div class="flex items-end gap-2">
      <input
        type="color"
        name="color"
        bind:value={color}
        aria-label="Color"
        class="h-9 w-10 cursor-pointer rounded-md bg-transparent"
      />
      <div class="min-w-0 flex-1">
        <Input label="Name" name="name" required maxlength={50} autocomplete="off" />
      </div>
    </div>
    <Input
      label="Description"
      name="description"
      maxlength={100}
      autocomplete="off"
      description="Optional. GitHub shows up to 100 characters."
    />
    <div><Button type="submit">Add label</Button></div>
  </form>
</SettingsSection>
