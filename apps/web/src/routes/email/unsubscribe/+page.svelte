<script lang="ts">
import { Button } from "@sivir-ui/svelte";
import AuthCard from "#lib/components/AuthCard.svelte";
import FormError from "#lib/components/FormError.svelte";
import Notice from "#lib/components/Notice.svelte";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>Unsubscribe · Tail</title></svelte:head>

<AuthCard title="Unsubscribe from all Tail email alerts?">
  <div class="flex flex-col gap-4">
    {#if form?.unsubscribed}
      <Notice
        message="You're unsubscribed. Tail won't send you email alerts. Account emails, such as password resets, still arrive."
      />
    {:else if !data.hasToken}
      <FormError
        message="This unsubscribe link is missing its token. Change your email alerts in your settings instead."
      />
    {:else}
      <FormError message={form?.message} />
      <p class="text-foreground-muted">
        This turns off every email alert. Account emails, such as password resets, still arrive.
      </p>
      <form method="POST">
        <Button type="submit">Unsubscribe</Button>
      </form>
    {/if}
    <p class="text-foreground-muted">
      To choose which alerts you get instead, go to <a
        class="text-primary underline-offset-2 hover:underline"
        href="/settings/notifications"
      >
        your notification settings
      </a>.
    </p>
  </div>
</AuthCard>
