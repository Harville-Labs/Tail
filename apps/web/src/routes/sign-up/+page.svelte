<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import AuthCard from "#lib/components/AuthCard.svelte";
import FormError from "#lib/components/FormError.svelte";
import SsoButtons from "#lib/components/SsoButtons.svelte";
import { actionKeepingNext } from "#lib/form-action.ts";
import { page } from "$app/state";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const failure = $derived(form && "message" in form ? form : null);
const checkEmail = $derived(form && "checkEmail" in form ? form.checkEmail : null);
</script>

<svelte:head><title>Create account · Tail</title></svelte:head>

{#if checkEmail}
  <AuthCard title="Check your email">
    <div class="flex flex-col gap-4">
      <p>
        Check your email to confirm your address. We sent a link to <span class="font-medium">
          {checkEmail}
        </span>. Open it to finish creating your account.
      </p>
      <p class="text-foreground-muted">
        No email after a few minutes? Check your spam folder, or <a
          class="text-primary underline-offset-2 hover:underline"
          href="/sign-in{page.url.search}"
        >
          sign in
        </a> to get a new link.
      </p>
    </div>
  </AuthCard>
{:else}
  <AuthCard title="Create your account">
    <div class="flex flex-col gap-4">
      <FormError message={failure?.message} />
      <SsoButtons providers={data.methods.providers} />
      {#if data.methods.passwordEnabled}
        {#if data.methods.providers.length > 0}
          <p class="text-center text-foreground-muted">or create an account with your email</p>
        {/if}
        <form
          method="POST"
          action={actionKeepingNext("password", page.url)}
          class="flex flex-col gap-4"
        >
          <Input
            label="Name"
            name="name"
            autocomplete="name"
            required
            value={failure?.values?.name ?? ""}
          />
          <Input
            label="Email"
            name="email"
            type="email"
            autocomplete="email"
            required
            value={failure?.values?.email ?? page.url.searchParams.get("email") ?? ""}
          />
          <Input
            label="Password"
            name="password"
            type="password"
            autocomplete="new-password"
            minlength={10}
            description="At least 10 characters."
            required
          />
          <Button type="submit">Create account</Button>
        </form>
      {:else}
        <p class="text-foreground-muted">
          This Tail instance uses single sign-on. Your account is created the first time you sign
          in.
        </p>
      {/if}
      <p class="text-foreground-muted">
        Have an account? <a
          class="text-primary underline-offset-2 hover:underline"
          href="/sign-in{page.url.search}"
        >
          Sign in
        </a>
      </p>
    </div>
  </AuthCard>
{/if}
