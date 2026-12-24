<script lang="ts">
import ArrowLeft from "@lucide/svelte/icons/arrow-left";
import { Badge, Button, Textarea } from "@sivir-ui/svelte";
import { cycleLabel, isClosedCategory } from "@tail/domain";
import { allowed } from "#lib/access.ts";
import { describeEvents } from "#lib/activity.ts";
import { BACK_STORAGE_KEY, type BackTarget, backTarget } from "#lib/back-to-list.ts";
import AttachmentDropzone from "#lib/components/AttachmentDropzone.svelte";
import BodyEditor from "#lib/components/BodyEditor.svelte";
import DeleteIssueDialog from "#lib/components/DeleteIssueDialog.svelte";
import DueDateField from "#lib/components/DueDateField.svelte";
import EstimateField from "#lib/components/EstimateField.svelte";
import ExternalAssignees from "#lib/components/ExternalAssignees.svelte";
import FieldSelect from "#lib/components/FieldSelect.svelte";
import FormError from "#lib/components/FormError.svelte";
import IssueParent from "#lib/components/IssueParent.svelte";
import IssueRelations from "#lib/components/IssueRelations.svelte";
import IssueRepositories from "#lib/components/IssueRepositories.svelte";
import IssueWatch from "#lib/components/IssueWatch.svelte";
import LabelPicker from "#lib/components/LabelPicker.svelte";
import PriorityIcon from "#lib/components/PriorityIcon.svelte";
import ProviderIcon from "#lib/components/ProviderIcon.svelte";
import StatusIcon from "#lib/components/StatusIcon.svelte";
import SubIssues from "#lib/components/SubIssues.svelte";
import Timeline from "#lib/components/Timeline.svelte";
import TitleEditor from "#lib/components/TitleEditor.svelte";
import { describeOrigin } from "#lib/issue-origin.ts";
import {
  formatDate,
  PRIORITY_OPTIONS,
  statusOptions,
  TYPE_LABELS,
  TYPE_OPTIONS,
} from "#lib/issues.ts";
import { isBackKey, isSetParentKey } from "#lib/shortcuts.ts";
import { enhance } from "$app/forms";
import { afterNavigate, goto } from "$app/navigation";
import type { ActionData, PageData } from "./$types";

let { data, form }: { data: PageData; form: ActionData } = $props();
const issue = $derived(data.issue);
const role = $derived(data.project.role);
const canTriage = $derived(allowed(role, "issue.triage"));
const canEditText = $derived(
  allowed(role, "issue.edit") ||
    (allowed(role, "issue.edit_own") && issue.reporter?.id === data.user?.id),
);
const canComment = $derived(allowed(role, "comment.create"));
const ownComment = (comment: { author: { id: string } | null }) =>
  comment.author !== null && comment.author.id === data.user?.id;
const canEditComment = (comment: { author: { id: string } | null }) =>
  ownComment(comment) && allowed(role, "comment.edit_own");
const canDeleteComment = (comment: { author: { id: string } | null }) =>
  canEditComment(comment) || allowed(role, "comment.delete");
const names = $derived({ users: new Map(data.members.map((m) => [m.userId, m.name])) });
const activity = $derived(describeEvents(
  data.events.filter((e) => e.kind !== "comment.created"),
  names,
));
const origin = $derived(describeOrigin(issue, data.links));
const synced = $derived(data.links.filter((link) => link.kind === "issue"));
const pullRequests = $derived(data.links.filter((link) => link.kind !== "issue"));
const pullRequestHeading = $derived(
  pullRequests.every((link) => link.kind === "merge_request") ? "Merge requests" : "Pull requests",
);
type PullRequestBadge = { label: string; variant: "success" | "secondary" | "info" | "error" };
const PR_STATES: Record<string, PullRequestBadge> = {
  open: { label: "Open", variant: "success" },
  draft: { label: "Draft", variant: "secondary" },
  merged: { label: "Merged", variant: "info" },
  closed: { label: "Closed", variant: "error" },
};
const prBadge = (state: string | null): PullRequestBadge =>
  PR_STATES[state ?? ""] ?? { label: state ?? "Unknown", variant: "secondary" };
const assigneeOptions = $derived([
  { value: "", label: "Nobody" },
  ...data.members.map((m) => ({ value: m.userId, label: m.name })),
]);
const milestoneOptions = $derived([
  { value: "", label: "None" },
  ...data.milestones
    .filter((m) => m.state === "open" || m.id === issue.milestone?.id)
    .map((m) => ({ value: m.id, label: m.state === "closed" ? `${m.title} (closed)` : m.title })),
]);
const canPlanCycle = $derived(allowed(role, "issue.edit"));
const cycleOptions = $derived([
  { value: "", label: "None" },
  ...data.cycles
    .filter((c) => c.state !== "past" || c.id === issue.cycle?.id)
    .map((c) => ({
      value: c.id,
      label: `${cycleLabel(c)}${c.state === "current" ? " (current)" : c.state === "past" ? " (ended)" : ""}`,
    })),
]);
let commenting = $state(false);
const canEdit = $derived(allowed(role, "issue.edit"));
const candidates = $derived(`/projects/${data.project.key}/issues/${issue.number}/candidates`);
const childIds = $derived(data.relations.subIssues.map((child) => child.id));
let parentOpen = $state(false);

let remembered = $state<BackTarget | null>(null);
const back = $derived(remembered ?? backTarget(null, data.project.key));
let cameFromBack = $state(false);

afterNavigate(({ from }) => {
  remembered = backTarget(sessionStorage.getItem(BACK_STORAGE_KEY), data.project.key);
  cameFromBack = from !== null && from.url.pathname + from.url.search === remembered.href;
});

/** History back keeps the list's scroll and loaded pages when that is where you came from. */
function goBack(event?: Event) {
  event?.preventDefault();
  if (cameFromBack) history.back();
  else goto(back.href);
}

function onkeydown(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const { key, metaKey, ctrlKey, altKey, shiftKey } = event;
  if (isBackKey({ key, metaKey, ctrlKey, altKey, shiftKey, target })) {
    event.preventDefault();
    goBack();
    return;
  }
  if (!canEdit || !isSetParentKey({ key, metaKey, ctrlKey, altKey, shiftKey, target })) return;
  event.preventDefault();
  parentOpen = true;
}
</script>

<svelte:window {onkeydown} />

<svelte:head><title>{issue.key} {issue.title} · Tail</title></svelte:head>

<div class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
  <article class="flex min-w-0 flex-col gap-6">
    <header class="flex flex-col gap-2">
      <a
        href={back.href}
        onclick={goBack}
        class="inline-flex w-fit items-center gap-1.5 rounded-[var(--radius-md)] text-foreground-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-ring)]"
      >
        <ArrowLeft aria-hidden="true" class="size-4" />
        {back.label}
        <kbd class="ml-1 rounded border border-border px-1 text-xs font-normal">Esc</kbd>
      </a>
      <p class="text-foreground-muted">
        <span class="whitespace-nowrap tabular-nums">
          {issue.key}<span aria-hidden="true" class="pl-1.5">·</span>
        </span>
        <span>
          {origin.text}
          {#if origin.link}
            <a
              href={origin.link.url}
              rel="noopener noreferrer"
              target="_blank"
              class="text-foreground underline-offset-2 hover:underline"
            >
              {origin.link.label}
            </a>
          {/if}
          {#if origin.author}
            opened by
            {#if origin.author.url}
              <a
                href={origin.author.url}
                rel="noopener noreferrer"
                target="_blank"
                class="text-foreground underline-offset-2 hover:underline"
              >
                {origin.author.name}
              </a>
            {:else}
              <span class="text-foreground">{origin.author.name}</span>
            {/if}
          {/if}
          on {formatDate(issue.createdAt)}
        </span>
      </p>
      <TitleEditor
        title={issue.title}
        issueKey={issue.key}
        version={issue.version}
        editable={canEditText}
      />
    </header>

    <BodyEditor
      body={issue.body}
      version={issue.version}
      editable={canEditText}
      projectKey={data.project.key}
      attachments={data.attachments.filter((a) => a.commentId === null)}
    />

    <SubIssues
      subIssues={data.relations.subIssues}
      progress={data.relations.progress}
      exclude={[issue.id, ...(issue.parent ? [issue.parent.id] : []), ...childIds]}
      candidates="{candidates}?scope=project"
      editable={canEdit}
    />

    <IssueRelations
      relations={data.relations.relations}
      hidden={data.relations.hidden}
      self={issue.id}
      {candidates}
      editable={canEdit}
    />

    <section aria-labelledby="activity" class="flex flex-col gap-4 border-t border-border pt-6">
      <h2 id="activity" class="font-medium">Activity</h2>
      <Timeline
        comments={data.comments}
        {activity}
        attachments={data.attachments}
        canEdit={canEditComment}
        canDelete={canDeleteComment}
        synced={synced.length > 0}
      />
      {#if canComment}
        <form
          method="POST"
          action="?/comment"
          class="flex flex-col gap-3"
          use:enhance={() => {
            commenting = true;
            return async ({ update }) => {
              commenting = false;
              await update();
            };
          }}
        >
          <FormError message={form?.message} />
          <AttachmentDropzone projectKey={data.project.key}>
            <Textarea
              label="Add a comment"
              name="body"
              rows={4}
              autoresize
              required
              description="Markdown is supported."
            />
          </AttachmentDropzone>
          <div><Button type="submit" loading={commenting}>Comment</Button></div>
        </form>
      {/if}
    </section>
  </article>

  <aside
    class="order-first flex flex-col gap-1 border-b border-border pb-4 lg:order-none lg:sticky lg:top-6 lg:self-start lg:border-0 lg:pb-0"
    aria-label="Details"
  >
    <FieldSelect
      label="Status"
      name="status"
      value={issue.status.id}
      options={statusOptions(data.statuses)}
      version={issue.version}
      disabled={!canTriage}
    >
      {#snippet display()}<StatusIcon status={issue.status} label />{/snippet}
    </FieldSelect>
    <FieldSelect
      label="Priority"
      name="priority"
      value={issue.priority}
      options={PRIORITY_OPTIONS}
      version={issue.version}
      disabled={!canTriage}
    >
      {#snippet display()}<PriorityIcon priority={issue.priority} label />{/snippet}
    </FieldSelect>
    <FieldSelect
      label="Type"
      name="type"
      value={issue.type}
      options={TYPE_OPTIONS}
      version={issue.version}
      disabled={!canTriage}
    >
      {#snippet display()}{TYPE_LABELS[issue.type]}{/snippet}
    </FieldSelect>
    <FieldSelect
      label="Assignee"
      name="assigneeId"
      value={issue.assignee?.id ?? ""}
      options={assigneeOptions}
      version={issue.version}
      disabled={!canTriage}
    >
      {#snippet display()}
        <span class={issue.assignee ? "" : "text-foreground-muted"}>
          {issue.assignee?.name ?? "Nobody"}
        </span>
      {/snippet}
    </FieldSelect>
    <ExternalAssignees
      links={synced}
      assignee={issue.assignee}
      unlinked={issue.assignee ? (data.unlinkedProviders[issue.assignee.id] ?? []) : []}
      hint={data.accountHint}
    />
    <LabelPicker
      labels={data.labels}
      selected={issue.labels}
      version={issue.version}
      disabled={!canTriage}
    />
    <FieldSelect
      label="Milestone"
      name="milestone"
      link={issue.milestone
        ? {
            href: `/projects/${data.project.key}/milestones/${issue.milestone.id}`,
            label: `Open milestone ${issue.milestone.title}`,
          }
        : null}
      value={issue.milestone?.id ?? ""}
      options={milestoneOptions}
      version={issue.version}
      disabled={!canTriage}
    >
      {#snippet display()}
        {#if issue.milestone}
          {issue.milestone.title}
        {:else}
          <span class="text-foreground-muted">None</span>
        {/if}
      {/snippet}
    </FieldSelect>
    {#if data.cycleSettings.enabled || issue.cycle}
      <FieldSelect
        label="Cycle"
        name="cycle"
        link={issue.cycle
          ? {
              href: `/projects/${data.project.key}/cycles/${issue.cycle.number}`,
              label: `Open ${cycleLabel(issue.cycle)}`,
            }
          : null}
        value={issue.cycle?.id ?? ""}
        options={cycleOptions}
        version={issue.version}
        disabled={!canPlanCycle || !data.cycleSettings.enabled}
      >
        {#snippet display()}
          {#if issue.cycle}
            {cycleLabel(issue.cycle)}
          {:else}
            <span class="text-foreground-muted">None</span>
          {/if}
        {/snippet}
      </FieldSelect>
    {/if}
    <DueDateField
      value={issue.dueDate}
      closed={isClosedCategory(issue.status.category)}
      version={issue.version}
      disabled={!canTriage}
    />
    <EstimateField value={issue.estimate} version={issue.version} disabled={!canTriage} />
    <IssueParent
      parent={data.relations.parent}
      exclude={[issue.id, ...childIds]}
      candidates="{candidates}?scope=project"
      editable={canEdit}
      bind:open={parentOpen}
    />
    <IssueWatch state={data.watch} />
    {#if issue.reporterEmail}
      <div class="grid min-h-[var(--size-control-md)] grid-cols-[6rem_1fr] items-center gap-2">
        <span class="text-foreground-muted">Reporter</span>
        <a
          class="truncate px-3 text-primary underline-offset-2 hover:underline"
          href="mailto:{issue.reporterEmail}"
        >
          {issue.reporterEmail}
        </a>
      </div>
    {/if}
    <IssueRepositories
      links={synced}
      repositories={data.repositories}
      canAdd={allowed(role, "issue.edit")}
    />
    {#if pullRequests.length}
      <div class="mt-3 flex flex-col gap-2 border-t border-border pt-4">
        <h2 class="text-foreground-muted">{pullRequestHeading}</h2>
        <ul class="flex flex-col gap-1.5">
          {#each pullRequests as link (link.externalUrl)}
            {@const badge = prBadge(link.state)}
            <li>
              <a
                href={link.externalUrl}
                rel="noopener noreferrer"
                target="_blank"
                class="flex items-start gap-2 rounded-md py-1 hover:text-foreground-muted"
                title={link.closesIssue ? "Closes this issue when merged" : undefined}
              >
                <ProviderIcon provider={link.provider} class="mt-0.5 size-4 shrink-0" />
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="truncate">{link.title}</span>
                  <span class="truncate text-foreground-muted">
                    {link.repo}#{link.externalNumber}{link.closesIssue ? " · closes" : ""}
                  </span>
                </span>
                <Badge variant={badge.variant}>{badge.label}</Badge>
              </a>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
    {#if allowed(role, "issue.delete")}
      <div class="mt-3 flex flex-col border-t border-border pt-4">
        <DeleteIssueDialog issueKey={issue.key} plan={data.deletePlan} />
      </div>
    {/if}
  </aside>
</div>
