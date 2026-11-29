<script lang="ts">
import { Badge, Card } from '@sivir-ui/svelte';
import PageHeader from '#lib/components/PageHeader.svelte';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();
const settings = $derived(data.settings);
</script>

<svelte:head><title>Sign-in settings · Tail</title></svelte:head>

<PageHeader
  title="Sign-in settings"
  subtitle="Read from the server's environment. Change them in your deployment and restart Tail; docs/self-hosting/sso.md explains each one."
/>

<div class="flex flex-col gap-6">
  <Card.Root>
    <Card.Header>
      <Card.Title>General</Card.Title>
    </Card.Header>
    <Card.Content>
      <dl class="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
        <dt class="text-foreground-muted">Email and password</dt>
        <dd class="justify-self-start">
          <Badge variant={settings.passwordEnabled ? 'success' : 'secondary'}>
            {settings.passwordEnabled ? 'On' : 'Off (SSO only)'}
          </Badge>
        </dd>
        <dt class="text-foreground-muted">New accounts allowed from</dt>
        <dd>
          {settings.allowedEmailDomains.length > 0
            ? settings.allowedEmailDomains.join(', ')
            : 'Any email domain'}
        </dd>
      </dl>
    </Card.Content>
  </Card.Root>

  {#each settings.providers as provider (provider.id)}
    <Card.Root>
      <Card.Header>
        <Card.Title>{provider.name}</Card.Title>
      </Card.Header>
      <Card.Content>
        <dl class="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 break-all">
          <dt class="text-foreground-muted">Provider id</dt>
          <dd><code>{provider.id}</code></dd>
          <dt class="text-foreground-muted">Issuer</dt>
          <dd><code>{provider.issuer}</code></dd>
          <dt class="text-foreground-muted">Client id</dt>
          <dd><code>{provider.clientId}</code></dd>
          <dt class="text-foreground-muted">Redirect URI</dt>
          <dd><code>{provider.redirectUri}</code></dd>
          <dt class="text-foreground-muted">Scopes</dt>
          <dd>{provider.scopes.join(' ')}</dd>
          <dt class="text-foreground-muted">Trusts email</dt>
          <dd>{provider.trustEmail ? 'Yes' : 'Only when the provider marks it verified'}</dd>
          <dt class="text-foreground-muted">Instance admins</dt>
          <dd>
            {#if provider.admin}
              <code>{provider.admin.claim}</code> contains {provider.admin.values.join(' or ')}
            {:else}
              Not mapped
            {/if}
          </dd>
        </dl>
      </Card.Content>
    </Card.Root>
  {:else}
    <p class="text-foreground-muted">No OIDC providers are configured.</p>
  {/each}
</div>
