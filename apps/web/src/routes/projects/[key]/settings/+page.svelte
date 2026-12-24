<script lang="ts">
import { Button, Input, Textarea } from "@sivir-ui/svelte";
import { allowed } from "#lib/access.ts";
import FormError from "#lib/components/FormError.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const editable = $derived(allowed(data.project.role, "project.manage"));
let saving = $state(false);
</script>

<svelte:head><title>Settings · {data.project.name} · Tail</title></svelte:head>

<SettingsSection
  title="General"
  description={editable ? undefined : "Only project owners can change the name and description."}
>
  <form
    method="POST"
    class="flex max-w-lg flex-col gap-4"
    use:enhance={() => {
      saving = true;
      return async ({ update }) => {
        saving = false;
        await update({ reset: false });
      };
    }}
  >
    <FormError message={form?.message} />
    <Input
      label="Name"
      name="name"
      required
      maxlength={100}
      value={form?.values?.name ?? data.project.name}
      disabled={!editable}
    />
    <Input
      label="Key"
      value={data.project.key}
      disabled
      description="Issue keys start with it, like {data.project.key}-12. It can't change."
    />
    <Textarea
      label="Description"
      name="description"
      rows={3}
      maxlength={2000}
      value={form?.values?.description ?? data.project.description}
      disabled={!editable}
    />
    {#if editable}
      <div class="flex items-center gap-3">
        <Button type="submit" loading={saving}>Save</Button>
        <span aria-live="polite" class="text-foreground-muted">{form?.saved ? "Saved." : ""}</span>
      </div>
    {/if}
  </form>
</SettingsSection>
