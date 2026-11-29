<script lang="ts">
import { Button, Input } from '@sivir-ui/svelte';
import AuthCard from '#lib/components/AuthCard.svelte';
import FormError from '#lib/components/FormError.svelte';
import { page } from '$app/state';
import type { ActionData } from './$types';

let { form }: { form: ActionData } = $props();
</script>

<svelte:head><title>Create account · Tail</title></svelte:head>

<AuthCard title="Create your account">
  <form method="POST" class="flex flex-col gap-4">
    <FormError message={form?.message} />
    <Input label="Name" name="name" autocomplete="name" required value={form?.values.name ?? ''} />
    <Input label="Email" name="email" type="email" autocomplete="email" required value={form?.values.email ?? ''} />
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
    <p class="text-foreground-muted">
      Have an account? <a class="underline" href="/sign-in{page.url.search}">Sign in</a>
    </p>
  </form>
</AuthCard>
