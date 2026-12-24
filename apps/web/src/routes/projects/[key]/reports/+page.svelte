<script lang="ts">
import ChevronRight from "@lucide/svelte/icons/chevron-right";
import { REPORT_TITLES } from "@tail/domain";
import { REPORT_DESCRIPTIONS } from "#lib/reports.ts";
import type { PageData } from "./$types";

let { data }: { data: PageData } = $props();
const base = $derived(`/projects/${data.project.key}/reports`);
</script>

<svelte:head><title>Reports · {data.project.name} · Tail</title></svelte:head>

<ul class="grid gap-4 md:grid-cols-2">
  {#each data.reports as report (report.name)}
    <li>
      <a
        href="{base}/{report.name}"
        class="group flex h-full flex-col gap-2 rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)] transition-colors duration-[var(--motion-duration-hover)] hover:bg-secondary/60"
      >
        <span class="flex items-center gap-2 font-medium">
          <span class="flex-1">{REPORT_TITLES[report.name]}</span>
          <ChevronRight
            size={16}
            class="text-foreground-muted transition-transform duration-[var(--motion-duration-hover)] group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </span>
        <span class="text-sm text-foreground-muted">{REPORT_DESCRIPTIONS[report.name]}</span>
        <span class="text-sm">{report.summary ?? report.problem}</span>
      </a>
    </li>
  {/each}
</ul>
