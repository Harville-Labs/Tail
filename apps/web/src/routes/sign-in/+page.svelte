<script lang="ts">
import { Button, Input } from '@sivir-ui/svelte';
import AuthCard from '#lib/components/AuthCard.svelte';
import FormError from '#lib/components/FormError.svelte';
import { page } from '$app/state';
import type { ActionData } from './$types';

let { form }: { form: ActionData } = $props();
</script>

<svelte:head><title>Sign in · Tail</title></svelte:head>

<AuthCard title="Sign in">
  <form method="POST" class="flex flex-col gap-4">
    <FormError message={form?.message} />
    <Input label="Email" name="email" type="email" autocomplete="email" required value={form?.values.email ?? ''} />
    <Input label="Password" name="password" type="password" autocomplete="current-password" required />
    <Button type="submit">Sign in</Button>
    <p class="text-foreground-muted">
      No account? <a class="underline" href="/sign-up{page.url.search}">Create one</a>
    </p>
  </form>
</AuthCard>
