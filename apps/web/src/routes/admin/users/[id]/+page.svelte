<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import FormError from "#lib/components/FormError.svelte";
import FormSelect from "#lib/components/FormSelect.svelte";
import LinkedAccountList from "#lib/components/LinkedAccountList.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const targets = $derived(data.linkable.map((choice) => ({
  value: `${choice.provider} ${choice.baseUrl}`,
  label: `${choice.provider === "github" ? "GitHub" : "GitLab"} at ${new URL(choice.webUrl).host}`,
})));
let target = $derived(targets[0]?.value ?? "");
const failure = $derived(form && "message" in form ? form.message : undefined);
</script>

<svelte:head><title>{data.person.name} · Instance admin · Tail</title></svelte:head>

<PageHeader title={data.person.name} subtitle={data.person.email} />

<SettingsSection
  title="Linked accounts"
  description="Sync maps assignees through these accounts. A link you set here skips the user's own proof, so check the username with them."
>
  <div class="flex max-w-2xl flex-col gap-6">
    <LinkedAccountList
      links={data.links}
      empty="{data.person.name} has linked no GitHub or GitLab account."
    />
    {#if targets.length > 0}
      <form method="POST" action="?/link" use:enhance class="flex flex-col gap-4">
        <FormError message={failure} />
        <FormSelect label="Provider" name="target" options={targets} bind:value={target} />
        <Input
          label="Username"
          name="login"
          required
          autocomplete="off"
          description="Replaces any account this user has linked there."
        />
        <div><Button type="submit">Link account</Button></div>
      </form>
    {/if}
  </div>
</SettingsSection>
