<script lang="ts">
import { Card } from '@sivir-ui/svelte';
import type { Snippet } from 'svelte';

let { title, children }: { title: string; children: Snippet } = $props();
</script>

<div class="mx-auto max-w-sm">
  <Card.Root>
    <Card.Header>
      <Card.Title>{title}</Card.Title>
    </Card.Header>
    <Card.Content>
      {@render children()}
    </Card.Content>
  </Card.Root>
</div>
