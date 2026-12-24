<script lang="ts">
import CircleAlert from "@lucide/svelte/icons/circle-alert";
import { Button, Input, Textarea } from "@sivir-ui/svelte";
import FormError from "#lib/components/FormError.svelte";
import PageHeader from "#lib/components/PageHeader.svelte";
import { keyProblem, suggestKey } from "#lib/project-key.ts";
import type { ActionData } from "./$types";

let { form }: { form: ActionData } = $props();

let key = $derived(form?.values.key ?? "");
let keyEdited = $derived(Boolean(form?.values.key));
let keyInput = $state<HTMLInputElement>();
let showError = $state(false);
let errorText = $state("");
const problem = $derived(keyProblem(key));

$effect(() => keyInput?.setCustomValidity(problem ?? ""));

function revealProblem() {
  if (!problem) return;
  errorText = problem;
  showError = true;
}

function updateError() {
  if (!problem) showError = false;
  else if (showError) errorText = problem;
}

function onNameInput(event: Event & { currentTarget: HTMLInputElement }) {
  if (keyEdited) return;
  key = suggestKey(event.currentTarget.value);
  updateError();
}

function onKeyInput(event: Event & { currentTarget: HTMLInputElement }) {
  const input = event.currentTarget;
  const { selectionStart, selectionEnd } = input;
  input.value = input.value.toUpperCase();
  input.setSelectionRange(selectionStart, selectionEnd);
  key = input.value;
  keyEdited = key !== "";
  updateError();
}

function onKeyInvalid(event: Event & { currentTarget: HTMLInputElement }) {
  event.preventDefault();
  revealProblem();
  if (event.currentTarget.form?.querySelector(":invalid") === event.currentTarget) {
    event.currentTarget.focus();
  }
}
</script>

<svelte:head><title>New project · Tail</title></svelte:head>

<PageHeader title="New project" />

<form method="POST" class="flex max-w-lg flex-col gap-4">
  <FormError message={form?.message} />
  <Input label="Name" name="name" required value={form?.values.name ?? ""} oninput={onNameInput} />
  <div class="flex flex-col">
    <Input
      label="Key"
      name="key"
      required
      autocomplete="off"
      autocapitalize="characters"
      spellcheck={false}
      description="2 to 10 letters, A to Z. Issue keys start with it, like ACME-12."
      value={key}
      bind:element={keyInput}
      oninput={onKeyInput}
      onblur={revealProblem}
      oninvalid={onKeyInvalid}
      aria-invalid={showError ? "true" : undefined}
      aria-describedby={showError ? "key-error" : undefined}
      class="aria-[invalid=true]:border-error"
    />
    <div
      class="grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none {showError
        ? 'grid-rows-[1fr] opacity-100'
        : 'grid-rows-[0fr] opacity-0'}"
    >
      <p
        id="key-error"
        aria-live="polite"
        class="flex min-h-0 items-center gap-1.5 overflow-hidden text-error"
      >
        {#if showError}
          <CircleAlert class="size-3.5 shrink-0" aria-hidden="true" />
          <span class="pt-1">{errorText}</span>
        {/if}
      </p>
    </div>
  </div>
  <Textarea label="Description" name="description" value={form?.values.description ?? ""} />
  <div><Button type="submit">Create project</Button></div>
</form>
