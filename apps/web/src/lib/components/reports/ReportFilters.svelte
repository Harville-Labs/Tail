<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import { cycleLabel, type ReportName } from "@tail/domain";
import FormSelect from "#lib/components/FormSelect.svelte";
import { TYPE_OPTIONS } from "#lib/issues.ts";
import type { ReportQuery } from "#lib/reports.ts";

let {
  name,
  search,
  range,
  labels,
  members,
  cycles,
  milestones,
}: {
  name: ReportName;
  search: ReportQuery;
  /** The range the report covered, shown when the URL leaves it out. */
  range: { from: string; to: string } | null;
  labels: readonly { name: string }[];
  members: readonly { userId: string; name: string }[];
  cycles: readonly { number: number; name: string; startDate: string }[];
  milestones: readonly { id: string; title: string }[];
} = $props();

const ANY = { value: "", label: "Any" };
const kept = $derived(
  ["unit", "view"].flatMap((key) => {
    const value = search.get(key);
    return value ? [[key, value] as const] : [];
  }),
);
let label = $state("");
let type = $state("");
let assignee = $state("");
let cycle = $state("");
let milestone = $state("");
$effect.pre(() => {
  label = search.get("label") ?? "";
  type = search.get("type") ?? "";
  assignee = search.get("assignee") ?? "";
  cycle = search.get("cycle") ?? "";
  milestone = search.get("milestone") ?? "";
});
</script>

<form
  method="GET"
  class="flex flex-wrap items-end gap-3"
  aria-label="Report filters"
  data-sveltekit-noscroll
>
  {#each kept as [key, value] (key)}<input type="hidden" name={key} {value} />{/each}
  {#if name === "burndown"}
    <div class="w-48">
      <FormSelect
        label="Cycle"
        name="cycle"
        bind:value={cycle}
        options={[
          { value: "", label: "Running now" },
          ...cycles.map((c) => ({ value: String(c.number), label: cycleLabel(c) })),
        ]}
      />
    </div>
  {:else}
    {#if name === "milestone"}
      <div class="w-52">
        <FormSelect
          label="Milestone"
          name="milestone"
          bind:value={milestone}
          options={[
            { value: "", label: "Due soonest" },
            ...milestones.map((m) => ({ value: m.title, label: m.title })),
          ]}
        />
      </div>
    {:else}
      <div class="w-40">
        <Input
          type="date"
          label="From"
          name="from"
          value={search.get("from") ?? range?.from ?? ""}
        />
      </div>
      <div class="w-40">
        <Input type="date" label="To" name="to" value={search.get("to") ?? range?.to ?? ""} />
      </div>
    {/if}
    <div class="w-40">
      <FormSelect
        label="Label"
        name="label"
        bind:value={label}
        options={[ANY, ...labels.map((l) => ({ value: l.name, label: l.name }))]}
      />
    </div>
    <div class="w-36">
      <FormSelect label="Type" name="type" bind:value={type} options={[ANY, ...TYPE_OPTIONS]} />
    </div>
    <div class="w-44">
      <FormSelect
        label="Assignee"
        name="assignee"
        bind:value={assignee}
        options={[
          ANY,
          { value: "none", label: "Unassigned" },
          ...members.map((m) => ({ value: m.userId, label: m.name })),
        ]}
      />
    </div>
  {/if}
  <div class="flex gap-2">
    <Button type="submit" variant="secondary">Apply</Button>
    <Button href="?" variant="ghost">Reset</Button>
  </div>
</form>
