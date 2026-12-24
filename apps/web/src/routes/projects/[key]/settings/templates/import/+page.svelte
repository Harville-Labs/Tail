<script lang="ts">
import { Button } from "@sivir-ui/svelte";
import FormError from "#lib/components/FormError.svelte";
import Notice from "#lib/components/Notice.svelte";
import SettingsSection from "#lib/components/SettingsSection.svelte";
import TemplateImportSource from "#lib/components/TemplateImportSource.svelte";
import { importSummary } from "#lib/template-import.ts";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const summary = $derived(form && "result" in form && form.result ? importSummary(form.result) : []);
</script>

<svelte:head><title>Import templates · {data.project.name} · Tail</title></svelte:head>

<SettingsSection
  title="Import templates"
  description="Tail reads the issue templates in each connected repository. Labels match the project's labels by name."
>
  <div>
    <Button variant="ghost" size="sm" href="/projects/{data.project.key}/settings/templates">
      Back to templates
    </Button>
  </div>
  <FormError message={form && "message" in form ? form.message : undefined} />
  {#if summary.length}
    <Notice message={summary.join(" ")} />
  {/if}
  {#each data.sources as source (source.integrationId)}
    <TemplateImportSource {source} />
  {:else}
    <p class="text-foreground-muted">
      This project has no connected repositories. Connect one in Integrations to import its
      templates.
    </p>
  {/each}
</SettingsSection>
