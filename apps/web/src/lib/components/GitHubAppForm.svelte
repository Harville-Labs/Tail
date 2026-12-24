<script lang="ts">
import { Button, Input, RadioGroup } from "@sivir-ui/svelte";
import { enhance } from "$app/forms";

/**
 * Creates the GitHub App: the admin picks the account it belongs to, Tail signs a manifest, and
 * this form posts it to GitHub, which asks them to confirm the name.
 */
let { action }: { action: string } = $props();

let owner = $state<"user" | "organization">("organization");
let prepared = $state<{ action: string; manifest: string } | null>(null);
let message = $state("");
let submitting = $state(false);
let toGitHub: HTMLFormElement | undefined = $state();

$effect(() => {
  if (prepared && toGitHub) toGitHub.submit();
});
</script>

<form
  method="POST"
  {action}
  class="flex flex-col gap-4"
  use:enhance={() => {
    submitting = true;
    message = "";
    return async ({ result, update }) => {
      submitting = false;
      if (result.type === "success" && result.data?.prepared) {
        prepared = result.data.prepared as { action: string; manifest: string };
      } else if (result.type === "failure") {
        message = String(result.data?.message ?? "Tail could not prepare the app.");
      } else {
        await update({ reset: false });
      }
    };
  }}
>
  <fieldset class="flex flex-col gap-2">
    <legend class="mb-1 font-medium">Who owns the app</legend>
    <RadioGroup.Root bind:value={owner} name="owner" class="flex flex-col gap-2">
      <RadioGroup.Item
        value="organization"
        label="An organization"
        description="Recommended: the app outlives any one person’s account."
      />
      <RadioGroup.Item value="user" label="My personal account" />
    </RadioGroup.Root>
  </fieldset>
  {#if owner === "organization"}
    <Input
      label="Organization name"
      name="organization"
      required
      placeholder="acme"
      autocomplete="off"
    />
  {/if}
  <Input
    label="GitHub Enterprise Server URL"
    name="webUrl"
    placeholder="https://github.com"
    description="Leave empty for github.com. For Enterprise Server, the address you open GitHub at, like https://github.acme.com."
  />
  {#if message}<p class="text-sm text-error" role="alert">{message}</p>{/if}
  <div>
    <Button type="submit" disabled={submitting || prepared !== null}>
      {prepared ? "Opening GitHub…" : "Create GitHub App"}
    </Button>
  </div>
</form>

{#if prepared}
  <form bind:this={toGitHub} method="POST" action={prepared.action} class="hidden">
    <input type="hidden" name="manifest" value={prepared.manifest} />
  </form>
{/if}
