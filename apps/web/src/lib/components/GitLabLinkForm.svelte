<script lang="ts" module>
/** What the `gitlabCode` and `gitlabVerify` actions hand back to the page. */
export type GitLabLinkResult = {
  gitlab?: { code: string; token: string; username: string; webUrl: string };
  values?: Record<string, string>;
  message?: string;
} | null;
</script>

<script lang="ts">
import { Button, Input } from "@sivir-ui/svelte";
import FormError from "#lib/components/FormError.svelte";
import FormSelect from "#lib/components/FormSelect.svelte";
import { enhance } from "$app/forms";

let {
  targets,
  result,
}: { targets: { baseUrl: string; webUrl: string }[]; result: GitLabLinkResult } = $props();

const options = $derived(
  targets.map((target) => ({ value: target.baseUrl, label: new URL(target.webUrl).host })),
);
let baseUrl = $derived(targets[0]?.baseUrl ?? "");
const retry = $derived.by(() => {
  const values = result?.values;
  if (!values?.token) return null;
  return {
    token: values.token,
    code: values.code ?? "",
    username: values.username ?? "",
    webUrl: values.webUrl ?? "",
  };
});
const code = $derived(result?.gitlab ?? retry);
</script>

<div class="flex flex-col gap-4">
  <FormError message={result?.message} />
  {#if code}
    <form method="POST" action="?/gitlabVerify" use:enhance class="flex flex-col gap-4">
      <p>
        Set your status on <a
          class="text-primary underline-offset-2 hover:underline"
          href="{code.webUrl}/-/user_settings/profile"
          rel="noopener noreferrer"
          target="_blank"
        >
          GitLab
        </a> to include this code, then press Verify:
      </p>
      <code
        class="w-fit rounded-[var(--radius-md)] bg-card px-3 py-2 font-mono shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
        data-gitlab-code
      >
        {code.code}
      </code>
      <input type="hidden" name="token" value={code.token} />
      <input type="hidden" name="code" value={code.code} />
      <input type="hidden" name="username" value={code.username} />
      <input type="hidden" name="webUrl" value={code.webUrl} />
      <div><Button type="submit">Verify @{code.username}</Button></div>
    </form>
  {:else}
    <form method="POST" action="?/gitlabCode" use:enhance class="flex flex-col gap-4">
      {#if targets.length > 1}
        <FormSelect label="GitLab" name="baseUrl" {options} bind:value={baseUrl} />
      {:else}
        <input type="hidden" name="baseUrl" value={baseUrl} />
      {/if}
      <Input label="GitLab username" name="username" required autocomplete="off" />
      <div><Button type="submit">Get a code</Button></div>
    </form>
  {/if}
</div>
