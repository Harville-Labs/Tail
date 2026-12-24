<script lang="ts">
import { Alert, Button, RadioGroup } from "@sivir-ui/svelte";
import {
  ALERT_LEVEL_CHOICES,
  DELIVERY_CHOICES,
  DIGEST_HOUR_OPTIONS,
  initialTimeZone,
  PROJECT_LEVEL_DEFAULT,
  PROJECT_LEVEL_OPTIONS,
} from "#lib/alerts.ts";
import AutoSubmitSelect from "#lib/components/AutoSubmitSelect.svelte";
import AutoSubmitSwitch from "#lib/components/AutoSubmitSwitch.svelte";
import FormError from "#lib/components/FormError.svelte";
import FormSelect from "#lib/components/FormSelect.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import TimeZoneSelect from "#lib/components/TimeZoneSelect.svelte";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const settings = $derived(data.settings);
let level = $derived(settings.level as string);
let delivery = $derived(settings.delivery as string);
let digestHour = $derived(String(settings.digestHour));
let timeZone = $derived(settings.timeZone);
let saving = $state(false);

$effect(() => {
  timeZone = initialTimeZone(settings.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
});
</script>

<svelte:head><title>Notifications · Tail</title></svelte:head>

<PageHeader title="Email alerts" subtitle="Choose which updates Tail emails you about, and when." />

{#if !settings.mailEnabled}
  <div class="mb-6 max-w-2xl">
    <Alert.Root variant="info">
      <Alert.Description>
        This Tail instance has no SMTP server, so it sends no email. You can still save your
        settings; they apply once an administrator sets up email.
      </Alert.Description>
    </Alert.Root>
  </div>
{/if}

<SettingsSection title="Your default">
  <form
    method="POST"
    action="?/save"
    class="flex max-w-2xl flex-col gap-6"
    use:enhance={() => {
      saving = true;
      return async ({ update }) => {
        saving = false;
        await update({ reset: false });
      };
    }}
  >
    <FormError message={form && "message" in form ? form.message : undefined} />
    <fieldset class="flex flex-col gap-2">
      <legend class="mb-1 font-medium">Email me about</legend>
      <RadioGroup.Root name="level" bind:value={level}>
        {#each ALERT_LEVEL_CHOICES as choice (choice.value)}
          <RadioGroup.Item
            value={choice.value}
            label={choice.label}
            description={choice.description}
          />
        {/each}
      </RadioGroup.Root>
    </fieldset>
    <fieldset class="flex flex-col gap-2">
      <legend class="mb-1 font-medium">Send</legend>
      <RadioGroup.Root name="delivery" bind:value={delivery}>
        {#each DELIVERY_CHOICES as choice (choice.value)}
          <RadioGroup.Item
            value={choice.value}
            label={choice.label}
            description={choice.description}
          />
        {/each}
      </RadioGroup.Root>
    </fieldset>
    <div class="grid gap-4 sm:grid-cols-[10rem_1fr]">
      <FormSelect
        label="Digest time"
        name="digestHour"
        options={DIGEST_HOUR_OPTIONS}
        bind:value={digestHour}
      />
      <TimeZoneSelect
        label="Time zone"
        name="timeZone"
        bind:value={timeZone}
        description="The digest goes out at this hour in this zone."
      />
    </div>
    <div class="flex items-center gap-3">
      <Button type="submit" loading={saving}>Save</Button>
      <span aria-live="polite" class="text-foreground-muted">
        {form && "saved" in form ? "Saved." : ""}
      </span>
    </div>
  </form>
</SettingsSection>

<SettingsSection
  title="Projects"
  description="Watch a project to hear about all of its activity when your level is All activity. A project can also use its own level instead of your default."
>
  {#if settings.projects.length === 0}
    <p class="text-foreground-muted">You aren't in any projects yet.</p>
  {:else}
    <ul
      class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
    >
      {#each settings.projects as project (project.projectId)}
        <li class="flex flex-wrap items-center gap-3 px-4 py-2.5" data-project={project.key}>
          <div class="flex min-w-0 flex-1 basis-48 items-baseline gap-2">
            <span class="font-mono text-xs text-foreground-muted">{project.key}</span>
            <a
              class="truncate font-medium underline-offset-2 hover:underline"
              href="/projects/{project.key}"
            >
              {project.name}
            </a>
          </div>
          <div class="flex items-center gap-2">
            <span class="text-foreground-muted">Watch</span>
            <AutoSubmitSwitch
              action="?/projectWatch"
              name="watching"
              label="Watch {project.name}"
              checked={project.watching}
            >
              {#snippet fields()}<input
                  type="hidden"
                  name="projectId"
                  value={project.projectId}
                />{/snippet}
            </AutoSubmitSwitch>
          </div>
          <AutoSubmitSelect
            action="?/projectLevel"
            name="level"
            label="Alert level for {project.name}"
            value={project.level ?? PROJECT_LEVEL_DEFAULT}
            options={PROJECT_LEVEL_OPTIONS}
          >
            {#snippet fields()}<input
                type="hidden"
                name="projectId"
                value={project.projectId}
              />{/snippet}
          </AutoSubmitSelect>
        </li>
      {/each}
    </ul>
  {/if}
</SettingsSection>
