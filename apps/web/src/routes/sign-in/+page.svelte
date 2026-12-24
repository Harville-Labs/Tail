<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import AuthCard from "#lib/components/AuthCard.svelte";
import FormError from "#lib/components/FormError.svelte";
import Notice from "#lib/components/Notice.svelte";
import SsoButtons from "#lib/components/SsoButtons.svelte";
import { actionKeepingNext } from "#lib/form-action.ts";
import { page } from "$app/state";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>Sign in · Tail</title></svelte:head>

<AuthCard title="Sign in">
  <div class="flex flex-col gap-4">
    {#if data.passwordReset && !form}
      <Notice message="Your password was changed. Sign in with your new password." />
    {/if}
    <FormError message={form?.message ?? data.ssoError} />
    <SsoButtons providers={data.methods.providers} />
    {#if data.methods.passwordEnabled}
      {#if data.methods.providers.length > 0}
        <p class="text-center text-foreground-muted">or sign in with your email</p>
      {/if}
      <form
        method="POST"
        action={actionKeepingNext("password", page.url)}
        class="flex flex-col gap-4"
      >
        <Input
          label="Email"
          name="email"
          type="email"
          autocomplete="email"
          required
          value={form?.values.email ?? ""}
        />
        <Input
          label="Password"
          name="password"
          type="password"
          autocomplete="current-password"
          required
        />
        <Button type="submit">Sign in</Button>
      </form>
      {#if data.canResetPassword}
        <p class="text-foreground-muted">
          <a class="text-primary underline-offset-2 hover:underline" href="/forgot-password">
            Forgot your password?
          </a>
        </p>
      {/if}
      <p class="text-foreground-muted">
        No account? <a
          class="text-primary underline-offset-2 hover:underline"
          href="/sign-up{page.url.search}"
        >
          Create one
        </a>
      </p>
    {/if}
  </div>
</AuthCard>
