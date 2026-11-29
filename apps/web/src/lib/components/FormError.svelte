<script lang="ts">
import { Alert } from '@sivir-ui/svelte';

let { message }: { message: string | undefined } = $props();
</script>

<div aria-live="polite" class="contents">
  {#if message}
    <Alert.Root variant="error">
      <Alert.Description>{message}</Alert.Description>
    </Alert.Root>
  {/if}
</div>
