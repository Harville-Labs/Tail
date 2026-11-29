<script lang="ts">
import { Alert, type AlertVariant } from '@sivir-ui/svelte';

let { message, variant = 'success' }: { message: string; variant?: AlertVariant } = $props();
</script>

<div aria-live="polite">
  <Alert.Root {variant}>
    <Alert.Description>{message}</Alert.Description>
  </Alert.Root>
</div>
