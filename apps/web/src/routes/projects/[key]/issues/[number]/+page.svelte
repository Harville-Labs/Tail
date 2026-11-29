<script lang="ts">
import { Button, Card, Markdown, Textarea } from '@sivir-ui/svelte';
import { ISSUE_STATUSES } from '@tail/domain';
import FormError from '#lib/components/FormError.svelte';
import FormSelect from '#lib/components/FormSelect.svelte';
import StatusBadge from '#lib/components/StatusBadge.svelte';
import { formatDate, PRIORITY_LABELS, STATUS_LABELS } from '#lib/issues.ts';
import { enhance } from '$app/forms';
import type { ActionData, PageData } from './$types';

let { data, form }: { data: PageData; form: ActionData } = $props();
const issue = $derived(data.issue);
const canTriage = $derived(data.project.role !== 'reporter' && data.project.role !== 'viewer');
const canComment = $derived(data.project.role !== 'viewer');
const statusOptions = ISSUE_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }));
let status = $derived<string>(data.issue.status);
</script>

<svelte:head><title>{issue.key} {issue.title} · Tail</title></svelte:head>

<p class="mb-2"><a class="text-foreground-muted underline" href="/projects/{data.project.key}">{data.project.name}</a></p>
<div class="mb-6 flex flex-wrap items-start gap-3">
  <h1 class="min-w-0 flex-1 text-2xl font-semibold tracking-tight">
    <span class="font-mono text-foreground-muted">{issue.key}</span>
    {issue.title}
  </h1>
  <StatusBadge status={issue.status} />
</div>

<FormError message={form?.message} />

<div class="grid gap-6 md:grid-cols-[1fr_16rem]">
  <div class="flex flex-col gap-6">
    <Card.Root>
      <Card.Header>
        <Card.Description>
          {issue.reporter?.name ?? issue.reporterEmail ?? 'Someone'} opened this on {formatDate(issue.createdAt)}
        </Card.Description>
      </Card.Header>
      <Card.Content>
        {#if issue.body}
          <Markdown content={issue.body} />
        {:else}
          <p class="text-foreground-muted">No description.</p>
        {/if}
      </Card.Content>
    </Card.Root>

    <section aria-labelledby="comments" class="flex flex-col gap-3">
      <h2 id="comments" class="font-semibold">Comments</h2>
      {#each data.comments as comment (comment.id)}
        <Card.Root>
          <Card.Header>
            <Card.Description>
              {comment.author?.name ?? comment.externalAuthor ?? 'Someone'} · {formatDate(comment.createdAt)}
            </Card.Description>
          </Card.Header>
          <Card.Content><Markdown content={comment.body} /></Card.Content>
        </Card.Root>
      {:else}
        <p class="text-foreground-muted">No comments yet.</p>
      {/each}
      {#if canComment}
        <form method="POST" action="?/comment" use:enhance class="flex flex-col gap-3">
          <Textarea label="Add a comment" name="body" rows={4} required />
          <div><Button type="submit">Comment</Button></div>
        </form>
      {/if}
    </section>
  </div>

  <aside class="flex flex-col gap-4" aria-label="Details">
    {#if canTriage}
      <form method="POST" action="?/status" use:enhance class="flex flex-col gap-3">
        <FormSelect label="Status" name="status" options={statusOptions} bind:value={status} />
        <input type="hidden" name="version" value={issue.version} />
        <Button type="submit" variant="secondary" size="sm">Update status</Button>
      </form>
    {/if}
    <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      <dt class="text-foreground-muted">Priority</dt>
      <dd>{PRIORITY_LABELS[issue.priority]}</dd>
      <dt class="text-foreground-muted">Type</dt>
      <dd class="capitalize">{issue.type}</dd>
      <dt class="text-foreground-muted">Assignee</dt>
      <dd>{issue.assignee?.name ?? 'Nobody'}</dd>
      <dt class="text-foreground-muted">Labels</dt>
      <dd>{issue.labels.map((l) => l.name).join(', ') || 'None'}</dd>
    </dl>
  </aside>
</div>
