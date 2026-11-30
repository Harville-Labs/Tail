<script lang="ts">
import { Combobox, Label } from '@sivir-ui/svelte';
import { onMount } from 'svelte';
import { MENU_SCROLL } from '#lib/menu-class.ts';
import { type TimeZoneGroup, timeZoneGroups } from '#lib/time-zones.ts';

let {
  label,
  name,
  description,
  value = $bindable(),
}: { label: string; name: string; description?: string; value: string } = $props();

let groups = $state<TimeZoneGroup[]>([]);

onMount(() => {
  groups = timeZoneGroups(Intl.supportedValuesOf('timeZone'), new Date(), value);
});
</script>

<div class="flex flex-col gap-1.5">
  <Label>{label}</Label>
  <Combobox.Root bind:value>
    <Combobox.Trigger
      searchPlacement="menu"
      threshold={0.15}
      placeholder={value}
      aria-label={label}
      class="w-full"
    />
    <Combobox.Content class={MENU_SCROLL}>
      <Combobox.Results>
        {#each groups as group (group.region)}
          <div class="[&:not(:has([data-visible=true]))]:hidden">
            <Combobox.Label>{group.region}</Combobox.Label>
            {#each group.zones as zone (zone.value)}
              <Combobox.Item value={zone.value} label={zone.label} />
            {/each}
          </div>
        {/each}
      </Combobox.Results>
    </Combobox.Content>
  </Combobox.Root>
  <input type="hidden" {name} {value} />
  {#if description}
    <p class="text-sm text-foreground-muted">{description}</p>
  {/if}
</div>
