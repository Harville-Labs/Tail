<script lang="ts">
import { Button, Input } from '@sivir-ui/svelte';
import { PROJECT_ROLES } from '@tail/domain';
import { allowed } from '#lib/access.ts';
import AutoSubmitSelect from '#lib/components/AutoSubmitSelect.svelte';
import ConfirmAction from '#lib/components/ConfirmAction.svelte';
import FormError from '#lib/components/FormError.svelte';
import FormSelect from '#lib/components/FormSelect.svelte';
import SettingsSection from '#lib/components/SettingsSection.svelte';
import { formatDate } from '#lib/issues.ts';
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from '#lib/roles.ts';
import { enhance } from '$app/forms';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();
const manage = $derived(allowed(data.project.role, 'member.manage'));
const roleOptions = PROJECT_ROLES.map((value) => ({ value, label: ROLE_LABELS[value] }));
let role = $state('member');
let adding = $state(false);
const outcome = $derived(
  form && 'invited' in form
    ? `Invite sent to ${form.invited}.`
    : form && 'added' in form
      ? `Added ${form.added}.`
      : '',
);
</script>

<svelte:head><title>Members · {data.project.name} · Tail</title></svelte:head>

<SettingsSection
  title="Members"
  description={manage ? 'People in this project and what they can do.' : 'Only project owners can add, change, or remove members.'}
>
  <ul class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]">
    {#each data.members as member (member.userId)}
      <li class="flex flex-wrap items-center gap-3 px-4 py-2.5">
        <div class="flex min-w-0 flex-1 basis-48 flex-col">
          <span class="truncate font-medium">{member.name}{member.userId === data.user?.id ? ' (you)' : ''}</span>
          <span class="truncate text-foreground-muted">{member.email}</span>
        </div>
        {#if manage}
          <AutoSubmitSelect action="?/role" name="role" label="Role for {member.name}" value={member.role} options={roleOptions}>
            {#snippet fields()}<input type="hidden" name="userId" value={member.userId} />{/snippet}
          </AutoSubmitSelect>
          <ConfirmAction
            action="?/remove"
            trigger="Remove"
            title="Remove {member.name}?"
            description="{member.name} loses access to {data.project.name}. Their issues and comments stay. You can add them again later."
            confirm="Remove member"
          >
            {#snippet fields()}<input type="hidden" name="userId" value={member.userId} />{/snippet}
          </ConfirmAction>
        {:else}
          <span class="text-foreground-muted">{ROLE_LABELS[member.role]}</span>
        {/if}
      </li>
    {/each}
  </ul>
</SettingsSection>

{#if manage && data.invites.length > 0}
  <SettingsSection title="Pending invites" description="People who were emailed an invite and haven't accepted it yet.">
    <ul class="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]">
      {#each data.invites as invite (invite.id)}
        <li class="flex flex-wrap items-center gap-3 px-4 py-2.5" data-invite={invite.email}>
          <div class="flex min-w-0 flex-1 basis-48 flex-col">
            <span class="truncate font-medium">{invite.email}</span>
            <span class="text-foreground-muted">{ROLE_LABELS[invite.role]} · {invite.expiresAt.getTime() < Date.now() ? 'expired' : 'expires'} {formatDate(invite.expiresAt)}</span>
          </div>
          <ConfirmAction
            action="?/revokeInvite"
            trigger="Revoke"
            title="Revoke the invite for {invite.email}?"
            description="The link in their email stops working. You can invite them again later."
            confirm="Revoke invite"
          >
            {#snippet fields()}<input type="hidden" name="inviteId" value={invite.id} />{/snippet}
          </ConfirmAction>
        </li>
      {/each}
    </ul>
  </SettingsSection>
{/if}

{#if manage}
  <SettingsSection
    title="Add a member"
    description={data.mailEnabled
      ? "If they don't have a Tail account yet, Tail emails them an invite link."
      : 'They need a Tail account on this instance first.'}
  >
    <form
      method="POST"
      action="?/add"
      class="flex max-w-xl flex-col gap-4"
      use:enhance={() => {
        adding = true;
        return async ({ update }) => {
          adding = false;
          await update();
        };
      }}
    >
      <FormError message={form?.message} />
      <div class="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <Input label="Email" name="email" type="email" required autocomplete="off" value={form?.values && "email" in form.values ? form.values.email : ''} />
        <FormSelect label="Role" name="role" options={roleOptions} bind:value={role} />
      </div>
      <div class="flex items-center gap-3">
        <Button type="submit" loading={adding}>Add member</Button>
        <span aria-live="polite" class="text-foreground-muted">{outcome}</span>
      </div>
    </form>
  </SettingsSection>
{/if}

<SettingsSection title="Roles">
  <dl class="grid max-w-2xl gap-3 sm:grid-cols-[8rem_1fr]">
    {#each PROJECT_ROLES as r (r)}
      <dt class="font-medium">{ROLE_LABELS[r]}</dt>
      <dd class="text-foreground-muted">{ROLE_DESCRIPTIONS[r]}</dd>
    {/each}
  </dl>
</SettingsSection>
