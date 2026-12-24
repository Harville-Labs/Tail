<script lang="ts">
import AutoSubmitSelect from "#lib/components/AutoSubmitSelect.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import { formatDate } from "#lib/issues.ts";
import type { PageData } from "./$types";

let { data }: { data: PageData } = $props();
const roles = [
  { value: "admin", label: "Admin" },
  { value: "user", label: "User" },
];
</script>

<svelte:head><title>Instance admin · Tail</title></svelte:head>

<PageHeader
  title="Users"
  subtitle="Admins manage users and act as owner in every project. Users see only projects they belong to. Open a user to manage their linked GitHub and GitLab accounts."
/>

<div
  class="overflow-x-auto rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
>
  <table class="w-full min-w-[34rem] text-left">
    <thead class="text-foreground-muted">
      <tr class="border-b border-border">
        <th scope="col" class="px-4 py-2.5 font-medium">Name</th>
        <th scope="col" class="px-4 py-2.5 font-medium">Email</th>
        <th scope="col" class="px-4 py-2.5 text-right font-medium">Joined</th>
        <th scope="col" class="w-36 px-4 py-2.5 font-medium">Instance role</th>
      </tr>
    </thead>
    <tbody class="divide-y divide-border">
      {#each data.users as user (user.id)}
        <tr>
          <td class="px-4 py-2 font-medium">
            <a href="/admin/users/{user.id}" class="underline-offset-2 hover:underline">
              {user.name}
            </a>{user.id === data.user?.id ? " (you)" : ""}
          </td>
          <td class="max-w-64 truncate px-4 py-2 text-foreground-muted">{user.email}</td>
          <td class="px-4 py-2 text-right text-foreground-muted tabular-nums">
            {formatDate(user.createdAt)}
          </td>
          <td class="px-4 py-2">
            <AutoSubmitSelect
              action="?/role"
              name="role"
              label="Instance role for {user.name}"
              value={user.instanceRole}
              options={roles}
            >
              {#snippet fields()}<input type="hidden" name="userId" value={user.id} />{/snippet}
            </AutoSubmitSelect>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
