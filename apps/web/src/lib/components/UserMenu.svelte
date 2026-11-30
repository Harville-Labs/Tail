<script lang="ts">
import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
import { DropdownMenu } from '@sivir-ui/svelte';
import { isDark, parseTheme, THEME_STORAGE_KEY, type Theme } from '#lib/theme.ts';

let {
  user,
  onshortcuts,
}: { user: { name: string; email: string; isAdmin: boolean }; onshortcuts: () => void } = $props();

let theme = $state<Theme>('system');
let signOut: HTMLFormElement | undefined = $state();
const initials = $derived(
  user.name
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase(),
);

$effect(() => {
  try {
    theme = parseTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    theme = 'system';
  }
});

$effect(() => {
  const media = matchMedia('(prefers-color-scheme: dark)');
  const apply = () =>
    document.documentElement.classList.toggle('dark', isDark(theme, media.matches));
  apply();
  media.addEventListener('change', apply);
  return () => media.removeEventListener('change', apply);
});

function choose(value: string) {
  theme = parseTheme(value);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {}
}
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger variant="ghost" class="h-auto w-full justify-start gap-2 px-2 py-1.5">
    <span
      class="flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-medium"
      aria-hidden="true">{initials}</span
    >
    <span class="flex min-w-0 flex-1 flex-col items-start text-left">
      <span class="w-full truncate font-medium">{user.name}</span>
      <span class="w-full truncate text-xs text-foreground-muted">{user.email}</span>
    </span>
    <ChevronsUpDown size={14} class="shrink-0 text-foreground-muted" aria-hidden="true" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Content>
    <DropdownMenu.Item href="/settings/account">Linked accounts</DropdownMenu.Item>
    <DropdownMenu.Item href="/settings/notifications">Email alerts</DropdownMenu.Item>
    <DropdownMenu.Item href="/settings/tokens">API tokens</DropdownMenu.Item>
    {#if user.isAdmin}
      <DropdownMenu.Item href="/admin">Instance admin</DropdownMenu.Item>
    {/if}
    <DropdownMenu.Item callback={onshortcuts}>Keyboard shortcuts</DropdownMenu.Item>
    <DropdownMenu.Separator />
    <DropdownMenu.Label>Theme</DropdownMenu.Label>
    <DropdownMenu.RadioGroup value={theme} onValueChange={choose}>
      <DropdownMenu.RadioItem class="justify-start" value="system">System</DropdownMenu.RadioItem>
      <DropdownMenu.RadioItem class="justify-start" value="light">Light</DropdownMenu.RadioItem>
      <DropdownMenu.RadioItem class="justify-start" value="dark">Dark</DropdownMenu.RadioItem>
    </DropdownMenu.RadioGroup>
    <DropdownMenu.Separator />
    <DropdownMenu.Item callback={() => signOut?.requestSubmit()}>Sign out</DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
<form method="POST" action="/sign-out" bind:this={signOut} hidden></form>
