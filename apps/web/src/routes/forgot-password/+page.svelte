<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import AuthCard from "#lib/components/AuthCard.svelte";
import Notice from "#lib/components/Notice.svelte";
import type { ActionData } from "./$types";

let { form }: { form: ActionData } = $props();
</script>

<svelte:head><title>Reset your password · Tail</title></svelte:head>

<AuthCard title="Reset your password">
  <div class="flex flex-col gap-4">
    {#if form?.sent}
      <Notice
        message="If an account exists for that email, we sent a link to reset its password. The link works for one hour."
      />
    {:else}
      <p class="text-foreground-muted">
        Enter your account's email and we'll send you a link to choose a new password.
      </p>
      <form method="POST" class="flex flex-col gap-4">
        <Input label="Email" name="email" type="email" autocomplete="email" required />
        <Button type="submit">Send reset link</Button>
      </form>
    {/if}
    <p class="text-foreground-muted">
      <a class="text-primary underline-offset-2 hover:underline" href="/sign-in">Back to sign in</a>
    </p>
  </div>
</AuthCard>
