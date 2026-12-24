<script lang="ts">
import { Button, Input, Modal, RadioGroup } from "@sivir-ui/svelte";
import { TOKEN_EXPIRY_CHOICES } from "#lib/token-snippets.ts";
import { enhance } from "$app/forms";
import FormError from "./FormError.svelte";
import FormSelect from "./FormSelect.svelte";

let { open = $bindable(false), message }: { open: boolean; message: string | undefined } = $props();

const ACCESS = [
  {
    value: "read",
    label: "Read only",
    description: "Find and read issues, comments, and reports.",
  },
  {
    value: "write",
    label: "Read and write",
    description: "Also create and change issues, as your project roles allow.",
  },
];
const CARD =
  "rounded-[var(--radius-lg)] p-3 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)] transition-[background-color,box-shadow] duration-[var(--motion-duration-hover)] hover:bg-secondary/50 data-[state=checked]:bg-accent-tint data-[state=checked]:shadow-[inset_0_0_0_var(--border-size)_var(--color-primary)] has-[:focus-visible]:shadow-[var(--focus-ring)]";

let scope = $state("read");
let expires = $state("90");
let creating = $state(false);
const formId = $props.id();
</script>

<Modal.Root bind:open orientation="vertical">
  <Modal.Content size="xl">
    <form
      method="POST"
      action="?/create"
      id="create-token-{formId}"
      class="flex flex-col gap-4"
      use:enhance={() => {
        creating = true;
        return async ({ result, update }) => {
          creating = false;
          if (result.type === "success") open = false;
          await update();
        };
      }}
    >
      <Modal.Header>
        <Modal.Title>Create token</Modal.Title>
        <Modal.Description>
          The token acts as you, with your roles in each project.
        </Modal.Description>
      </Modal.Header>
      <Modal.Body class="flex flex-col gap-5">
        <FormError {message} />
        <Input
          label="Name"
          name="name"
          required
          maxlength={100}
          autocomplete="off"
          description="What it's for, like “Claude Code on my laptop”."
        />
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 font-medium">Access</legend>
          <RadioGroup.Root bind:value={scope} class="grid gap-2 sm:grid-cols-2">
            {#each ACCESS as choice (choice.value)}
              <RadioGroup.Item
                id="token-scope-{choice.value}"
                value={choice.value}
                label={choice.label}
                description={choice.description}
                class={CARD}
              />
            {/each}
          </RadioGroup.Root>
          <input type="hidden" name="scope" value={scope} />
        </fieldset>
        <div class="sm:max-w-48">
          <FormSelect
            label="Expires"
            name="expires"
            options={TOKEN_EXPIRY_CHOICES}
            bind:value={expires}
          />
        </div>
      </Modal.Body>
      <Modal.Footer class="justify-end gap-2">
        <Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
        <Button type="submit" form="create-token-{formId}" loading={creating}>Create token</Button>
      </Modal.Footer>
    </form>
  </Modal.Content>
</Modal.Root>
