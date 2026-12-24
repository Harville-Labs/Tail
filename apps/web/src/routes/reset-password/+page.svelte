<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import AuthCard from "#lib/components/AuthCard.svelte";
import FormError from "#lib/components/FormError.svelte";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>Choose a new password · Tail</title></svelte:head>

<AuthCard title="Choose a new password">
  <div class="flex flex-col gap-4">
    {#if data.invalid}
      <FormError message="This reset link was used or has expired. Ask for a new one." />
      <p>
        <a class="text-primary underline-offset-2 hover:underline" href="/forgot-password">
          Send a new link
        </a>
      </p>
    {:else}
      <FormError message={form?.message} />
      <form method="POST" class="flex flex-col gap-4">
        <input type="hidden" name="token" value={data.token} />
        <Input
          label="New password"
          name="password"
          type="password"
          autocomplete="new-password"
          minlength={10}
          description="At least 10 characters."
          required
        />
        <Button type="submit">Change password</Button>
      </form>
      {#if form?.message}
        <p class="text-foreground-muted">
          <a class="text-primary underline-offset-2 hover:underline" href="/forgot-password">
            Send a new link
          </a>
        </p>
      {/if}
    {/if}
  </div>
</AuthCard>
