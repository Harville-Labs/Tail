<script lang="ts">
import { Button } from "@sivir-ui/svelte";
import AuthCard from "#lib/components/AuthCard.svelte";
import FormError from "#lib/components/FormError.svelte";
import { ROLE_LABELS } from "#lib/roles.ts";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>Invitation · Tail</title></svelte:head>

{#if data.invite}
  <AuthCard title="Join {data.invite.projectName}">
    <div class="flex flex-col gap-4">
      <p>
        You're invited to {data.invite.projectName} as a
        {ROLE_LABELS[data.invite.role].toLowerCase()}. The invitation went to
        <span class="font-medium">{data.invite.email}</span>.
      </p>
      <FormError message={form?.message} />
      {#if data.signedInAs}
        <form method="POST" class="flex flex-col gap-3">
          <Button type="submit">Join {data.invite.projectName}</Button>
        </form>
        <p class="text-foreground-muted">You'll join as {data.signedInAs}.</p>
      {:else}
        <Button href={data.signUpHref}>Create an account</Button>
        <p class="text-foreground-muted">
          Have an account? <a
            class="text-primary underline-offset-2 hover:underline"
            href={data.signInHref}
          >
            Sign in
          </a> to accept.
        </p>
      {/if}
    </div>
  </AuthCard>
{:else}
  <AuthCard title="Invitation not found">
    <div class="flex flex-col gap-4">
      <FormError
        message="This invite link was used, revoked, or has expired. Ask the person who invited you for a new one."
      />
      <p>
        <a class="text-primary underline-offset-2 hover:underline" href="/projects">
          Go to your projects
        </a>
      </p>
    </div>
  </AuthCard>
{/if}
