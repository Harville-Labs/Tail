<script lang="ts">
import Mail from "@lucide/svelte/icons/mail";
import X from "@lucide/svelte/icons/x";
import { Avatar, Badge, Label } from "@sivir-ui/svelte";
import { panelIn } from "@sivir-ui/svelte/transition";
import { highlightRuns, matchPerson } from "@tail/domain";
import { initials } from "#lib/initials.ts";
import {
  type Candidate,
  localImage,
  type MemberOption,
  memberChoices,
} from "#lib/member-options.ts";
import HighlightedText from "./HighlightedText.svelte";

let {
  url,
  name,
  mailEnabled,
  invitedEmails,
  picked = $bindable(null),
}: {
  /** The candidates route, answering `{ candidates }` for `?q=`. */
  url: string;
  name: string;
  mailEnabled: boolean;
  invitedEmails: readonly string[];
  picked?: MemberOption | null;
} = $props();

const id = $props.id();
const listId = `${id}-listbox`;
let input = $state<HTMLInputElement>();
let query = $state("");
let open = $state(false);
let found = $state<{ query: string; candidates: Candidate[] } | null>(null);
let failure = $state<string | null>(null);
let activeId = $state<string | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let controller: AbortController | undefined;

const choices = $derived(
  memberChoices(found?.query ?? "", found?.candidates ?? [], { mailEnabled, invitedEmails }),
);
const options = $derived(choices.options);
const active = $derived(options.find((option) => option.id === activeId) ?? options[0] ?? null);
const status = $derived(
  found === null ? "" : `${options.length} ${options.length === 1 ? "option" : "options"}.`,
);

async function search(text: string) {
  controller?.abort();
  controller = new AbortController();
  try {
    const response = await fetch(`${url}?q=${encodeURIComponent(text)}`, {
      signal: controller.signal,
    });
    const body = await response.json();
    if (!response.ok) {
      failure = body?.error?.message ?? "Searching failed. Try again.";
      return;
    }
    failure = null;
    found = { query: text, candidates: body.candidates as Candidate[] };
    activeId = null;
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === "AbortError") return;
    failure = "Searching failed. Check your connection and try again.";
  }
}

function schedule(text: string, delay = 120) {
  clearTimeout(timer);
  timer = setTimeout(() => void search(text), delay);
}

function show() {
  if (open) return;
  open = true;
  if (found === null || found.query !== query) schedule(query, 0);
}

function choose(option: MemberOption) {
  picked = option;
  open = false;
  query = "";
  found = null;
}

function clear() {
  picked = null;
  queueMicrotask(() => input?.focus());
}

function move(step: number) {
  if (options.length === 0) return;
  const index = active ? options.indexOf(active) : -1;
  const next = options[(index + step + options.length) % options.length];
  if (!next) return;
  activeId = next.id;
  document.getElementById(`${id}-${next.id}`)?.scrollIntoView({ block: "nearest" });
}

function keydown(event: KeyboardEvent) {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!open) show();
    else move(event.key === "ArrowDown" ? 1 : -1);
  } else if (event.key === "Enter" && open && active) {
    event.preventDefault();
    choose(active);
  } else if (event.key === "Escape" && open) {
    event.preventDefault();
    open = false;
  }
}

function personRuns(candidate: Candidate) {
  const match = matchPerson(found?.query ?? "", candidate);
  return {
    name: highlightRuns(candidate.name, match?.name ?? []),
    email: highlightRuns(candidate.email, match?.email ?? []),
  };
}
</script>

{#snippet avatar(candidate: Candidate)}
  <Avatar.Root size="sm">
    {#if localImage(candidate.image)}<Avatar.Image src={localImage(candidate.image)} />{/if}
    <Avatar.Fallback>{initials(candidate.name)}</Avatar.Fallback>
  </Avatar.Root>
{/snippet}

<div class="relative flex flex-col gap-1.5">
  <Label for={`${id}-input`}>Person</Label>
  {#if picked}
    <div
      class="flex min-h-[var(--size-control-md)] items-center gap-2.5 rounded-[var(--radius-lg)] border-[length:var(--border-size)] border-border bg-[var(--color-field)] py-1 pr-1.5 pl-2"
      data-picked={picked.email}
    >
      {#if picked.kind === "person"}
        {@render avatar(picked.candidate)}
        <span class="flex min-w-0 flex-1 flex-col leading-tight">
          <span class="truncate font-medium">{picked.candidate.name}</span>
          <span class="truncate text-xs text-foreground-muted">{picked.email}</span>
        </span>
      {:else}
        <span
          class="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-tint text-primary"
          aria-hidden="true"
        >
          <Mail size={14} />
        </span>
        <span class="flex min-w-0 flex-1 flex-col leading-tight">
          <span class="truncate font-medium">{picked.email}</span>
          <span class="truncate text-xs text-foreground-muted">Gets an invite by email</span>
        </span>
      {/if}
      <button
        type="button"
        class="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground-muted transition-colors [transition-duration:var(--motion-duration-hover)] outline-none hover:bg-secondary hover:text-foreground focus-visible:shadow-[var(--focus-ring)] active:scale-[0.97]"
        aria-label="Choose someone else"
        onclick={clear}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  {:else}
    <input
      bind:this={input}
      bind:value={query}
      id={`${id}-input`}
      type="text"
      role="combobox"
      autocomplete="off"
      spellcheck="false"
      placeholder="Search by name or email"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={listId}
      aria-activedescendant={open && active ? `${id}-${active.id}` : undefined}
      class="flex min-h-[var(--size-control-md)] w-full rounded-[var(--radius-lg)] border-[length:var(--border-size)] border-border bg-[var(--color-field)] px-3 text-[var(--color-field-foreground)] [font-size:var(--font-size-body)] transition-[border-color,box-shadow] [transition-duration:var(--motion-duration-press)] ease-[var(--ease-out)] outline-none placeholder:text-foreground-muted focus-visible:border-primary focus-visible:shadow-[var(--focus-ring)] motion-reduce:transition-none"
      onfocus={show}
      onclick={show}
      onblur={() => (open = false)}
      oninput={() => {
        open = true;
        schedule(query);
      }}
      onkeydown={keydown}
    />
  {/if}
  <input type="hidden" {name} value={picked?.email ?? ""} />

  {#if open && !picked}
    <div
      in:panelIn
      class="absolute top-full right-0 left-0 z-30 mt-1.5 origin-top overflow-hidden rounded-[var(--radius-xl)] border-[length:var(--border-size)] border-border bg-card shadow-[var(--elevation-float)]"
    >
      <div
        id={listId}
        role="listbox"
        aria-label="People"
        tabindex="-1"
        class="sivir-collection-surface flex max-h-80 flex-col overflow-y-auto overscroll-contain p-1"
        onmousedown={(event) => event.preventDefault()}
      >
        {#if failure}
          <p class="px-2 py-2.5 text-sm text-error" role="alert">{failure}</p>
        {:else if found === null}
          <p class="px-2 py-2.5 text-sm text-foreground-muted">Searching…</p>
        {:else if options.length === 0 && !choices.note}
          <p class="px-2 py-2.5 text-sm text-foreground-muted">
            {found.query.trim() === ""
              ? "Everyone with an account is already a member."
              : mailEnabled
              ? "No one matches. Type their full email to invite them."
              : "No one matches."}
          </p>
        {/if}
        {#if !failure}
          {#if found !== null && found.query.trim() === "" && options.length > 0}
            <p class="px-2 pt-1.5 pb-1 text-xs font-medium text-foreground-muted">
              Recently active
            </p>
          {/if}
          {#each options as option (option.id)}
            <!-- svelte-ignore a11y_click_events_have_key_events (the input drives the keyboard through aria-activedescendant) -->
            <div
              id={`${id}-${option.id}`}
              role="option"
              aria-selected={active?.id === option.id}
              tabindex="-1"
              data-active={active?.id === option.id}
              class="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-lg)] px-2 py-1.5 text-left transition-colors [transition-duration:var(--motion-duration-hover)] data-[active=true]:bg-[color-mix(in_oklab,var(--color-foreground)_6%,transparent)] dark:data-[active=true]:bg-[color-mix(in_oklab,var(--color-foreground)_9%,transparent)]"
              onmouseenter={() => (activeId = option.id)}
              onclick={() => choose(option)}
            >
              {#if option.kind === "person"}
                {@const parts = personRuns(option.candidate)}
                {@render avatar(option.candidate)}
                <span class="flex min-w-0 flex-1 flex-col leading-tight">
                  <span class="truncate"><HighlightedText runs={parts.name} /></span>
                  <span class="truncate text-xs text-foreground-muted">
                    <HighlightedText runs={parts.email} />
                  </span>
                </span>
                {#if option.candidate.invited}<Badge variant="secondary">Invited</Badge>{/if}
              {:else}
                <span
                  class="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-tint text-primary"
                  aria-hidden="true"
                >
                  <Mail size={14} />
                </span>
                <span class="min-w-0 flex-1 truncate">
                  {option.resend ? "Send a new invite to" : "Invite"}
                  <span class="font-medium">{option.email}</span> by email
                </span>
              {/if}
            </div>
          {/each}
          {#if choices.note}
            <p class="px-2 py-2.5 text-sm text-foreground-muted">{choices.note}</p>
          {/if}
        {/if}
      </div>
    </div>
  {/if}
  <span class="sr-only" role="status" aria-live="polite">{open ? status : ""}</span>
</div>
