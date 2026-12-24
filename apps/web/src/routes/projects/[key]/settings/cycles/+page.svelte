<script lang="ts">
import { Button, Input, Switch } from "@sivir-ui/svelte";
import { WEEKDAY_LABELS, WEEKDAYS } from "@tail/domain";
import { allowed } from "#lib/access.ts";
import FormError from "#lib/components/FormError.svelte";
import FormSelect from "#lib/components/FormSelect.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import { enhance } from "$app/forms";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const editable = $derived(allowed(data.project.role, "cycle.manage"));
const settings = $derived(data.cycleSettings);
let enabled = $derived(settings.enabled);
let lengthWeeks = $derived(form?.values?.lengthWeeks ?? String(settings.lengthWeeks));
let startWeekday = $derived(form?.values?.startWeekday ?? String(settings.startWeekday));
let saving = $state(false);
const lengths = [1, 2, 3, 4].map((n) => ({
  value: String(n),
  label: n === 1 ? "1 week" : `${n} weeks`,
}));
const weekdays = WEEKDAYS.map((day) => ({ value: String(day), label: WEEKDAY_LABELS[day] }));
</script>

<svelte:head><title>Cycles · Settings · {data.project.name} · Tail</title></svelte:head>

<SettingsSection
  title="Cycles"
  description="A cycle is a fixed run of weeks with a set of issues to finish. When one ends, its open issues move to the next. Cycles stay in Tail; GitHub and GitLab don't get them."
>
  {#if editable}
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
      <input type="hidden" name="enabled" value={enabled ? "on" : ""} />
      <Switch
        checked={enabled}
        label="Run cycles in this project"
        onclick={() => (enabled = !enabled)}
      />
      <FormSelect label="Length" name="lengthWeeks" options={lengths} bind:value={lengthWeeks} />
      <FormSelect
        label="Starts on"
        name="startWeekday"
        options={weekdays}
        bind:value={startWeekday}
      />
      <Input
        label="Upcoming cycles to keep ahead"
        name="upcoming"
        type="number"
        min={1}
        max={6}
        required
        value={form?.values?.upcoming ?? String(settings.upcoming)}
        description="Tail creates this many cycles after the current one, so you can plan into them."
      />
      <Input
        label="Cooldown days between cycles"
        name="cooldownDays"
        type="number"
        min={0}
        max={14}
        required
        value={form?.values?.cooldownDays ?? String(settings.cooldownDays)}
        description="0 runs cycles back to back. A cooldown ends on the next start day, so it rounds up to it."
      />
      <div class="flex items-center gap-3">
        <Button type="submit" loading={saving}>Save</Button>
        <span aria-live="polite" class="text-foreground-muted">{form?.saved ? "Saved." : ""}</span>
      </div>
    </form>
  {:else}
    <p class="text-foreground-muted">
      {#if settings.enabled}
        Cycles run every {settings.lengthWeeks === 1 ? "week" : `${settings.lengthWeeks} weeks`},
        starting on {weekdays.find((w) => w.value === String(settings.startWeekday))?.label}.
        Maintainers and owners change this.
      {:else}
        Cycles are off. Maintainers and owners can turn them on.
      {/if}
    </p>
  {/if}
</SettingsSection>
