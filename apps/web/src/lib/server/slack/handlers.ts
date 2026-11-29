import { can, issuePath, parseIssueKey } from '@tail/domain';
import {
  escapeSlack,
  InvalidInputError,
  ServiceError,
  SLACK_SHORTCUT_ID,
  verifySlackRequest,
} from '@tail/server';
import { z } from 'zod';
import { identifySlackUser, type SlackIdentityDeps } from './identity.ts';
import { issueModal, MODAL_ID, ModalContext, parseSubmission } from './modal.ts';

export type SlackRequest = { headers: Headers; rawBody: string };

export type SlackDeps = SlackIdentityDeps & {
  signingSecret: string;
  fetch: typeof fetch;
  nowSeconds?: () => number;
};

const CommandForm = z.object({
  team_id: z.string().min(1),
  user_id: z.string().min(1),
  trigger_id: z.string().min(1),
  text: z.string().default(''),
  response_url: z.string().optional(),
});

const MessageAction = z.object({
  type: z.literal('message_action'),
  callback_id: z.string(),
  trigger_id: z.string().min(1),
  team: z.object({ id: z.string().min(1) }),
  user: z.object({ id: z.string().min(1) }),
  message: z.object({ text: z.string().default('') }),
  response_url: z.string().optional(),
});

const ViewSubmission = z.object({
  type: z.literal('view_submission'),
  team: z.object({ id: z.string().min(1) }),
  user: z.object({ id: z.string().min(1) }),
  view: z.object({
    callback_id: z.string(),
    private_metadata: z.string().default(''),
    state: z.object({ values: z.unknown() }),
  }),
});

const Interaction = z.union([MessageAction, ViewSubmission, z.object({ type: z.string() })]);

const unauthorized = () =>
  new Response('The Slack signature is missing or wrong.', { status: 401 });
const malformed = () => new Response('Tail could not read this Slack request.', { status: 400 });
const ok = () => new Response(null, { status: 200 });
const ephemeral = (text: string) => Response.json({ response_type: 'ephemeral', text });
const fieldErrors = (errors: Record<string, string>) =>
  Response.json({ response_action: 'errors', errors });

function verified(req: SlackRequest, deps: SlackDeps): boolean {
  return verifySlackRequest({
    signingSecret: deps.signingSecret,
    headers: req.headers,
    rawBody: req.rawBody,
    ...(deps.nowSeconds && { nowSeconds: deps.nowSeconds() }),
  });
}

/** Slack's response URLs live on its own hooks host; anything else is refused. */
function isSlackResponseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(^|\.)slack(-gov)?\.com$/.test(url.hostname);
  } catch {
    return false;
  }
}

async function tell(deps: SlackDeps, responseUrl: string | null | undefined, text: string) {
  if (!responseUrl || !isSlackResponseUrl(responseUrl)) return;
  const response = await deps.fetch(responseUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ response_type: 'ephemeral', replace_original: false, text }),
  });
  if (!response.ok) console.warn(`slack: response URL answered ${response.status}`);
}

/** Opens the issue modal for a linked user, or returns what to tell anyone else. */
async function openIssueModal(
  deps: SlackDeps,
  input: {
    teamId: string;
    userId: string;
    triggerId: string;
    title: string;
    body: string;
    responseUrl: string | null;
  },
): Promise<string | null> {
  const who = await identifySlackUser(deps, input.teamId, input.userId);
  if (who.kind === 'message') return who.text;
  const projects = (await deps.services.projects.list(who.actor)).filter(
    (p) => p.role !== null && can(p.role, 'issue.create'),
  );
  if (projects.length === 0) {
    return 'You can’t create issues in any Tail project yet. Ask a project owner to add you.';
  }
  await deps.slack.client(who.workspace.botToken ?? undefined).views.open({
    trigger_id: input.triggerId,
    view: issueModal({
      projects,
      title: input.title,
      body: input.body,
      context: { responseUrl: input.responseUrl },
    }),
  });
  return null;
}

/** `POST /integrations/slack/commands`: `/tail [title]` opens the issue modal. */
export async function slackCommand(req: SlackRequest, deps: SlackDeps): Promise<Response> {
  if (!verified(req, deps)) return unauthorized();
  const form = CommandForm.safeParse(Object.fromEntries(new URLSearchParams(req.rawBody)));
  if (!form.success) return malformed();
  const { data } = form;
  const message = await openIssueModal(deps, {
    teamId: data.team_id,
    userId: data.user_id,
    triggerId: data.trigger_id,
    title: data.text.trim(),
    body: '',
    responseUrl: data.response_url ?? null,
  });
  return message === null ? ok() : ephemeral(message);
}

function blockFor(error: ServiceError): string {
  const path = error instanceof InvalidInputError ? error.issues[0]?.path : undefined;
  return path === 'body' || path === 'type' ? path : 'title';
}

async function submitIssue(
  deps: SlackDeps,
  payload: z.infer<typeof ViewSubmission>,
): Promise<Response> {
  const who = await identifySlackUser(deps, payload.team.id, payload.user.id);
  if (who.kind === 'message') {
    return fieldErrors({ title: 'Link your Slack account to Tail first: run /tail for a link.' });
  }
  const submission = parseSubmission(payload.view.state.values);
  if (!submission.ok) return fieldErrors(submission.errors);
  const { projectId, ...fields } = submission.value;
  let issue: Awaited<ReturnType<typeof deps.services.issues.create>>;
  try {
    issue = await deps.services.issues.create(who.actor, projectId, fields);
  } catch (caught) {
    if (caught instanceof ServiceError) return fieldErrors({ [blockFor(caught)]: caught.message });
    throw caught;
  }
  const context = ModalContext.safeParse(safeJson(payload.view.private_metadata));
  const key = parseIssueKey(issue.key);
  if (context.success && key) {
    const url = `${deps.origin}${issuePath(key)}`;
    await tell(
      deps,
      context.data.responseUrl,
      `Created <${url}|${escapeSlack(`${issue.key}: ${issue.title}`)}>.`,
    );
  }
  return ok();
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** `POST /integrations/slack/interactions`: the message shortcut and the modal's submit. */
export async function slackInteraction(req: SlackRequest, deps: SlackDeps): Promise<Response> {
  if (!verified(req, deps)) return unauthorized();
  const raw = new URLSearchParams(req.rawBody).get('payload');
  const parsed = Interaction.safeParse(raw ? safeJson(raw) : null);
  if (!parsed.success) return malformed();
  const payload = parsed.data;

  const action = MessageAction.safeParse(payload);
  if (action.success && action.data.callback_id === SLACK_SHORTCUT_ID) {
    const { data } = action;
    const message = await openIssueModal(deps, {
      teamId: data.team.id,
      userId: data.user.id,
      triggerId: data.trigger_id,
      title: '',
      body: data.message.text,
      responseUrl: data.response_url ?? null,
    });
    if (message !== null) await tell(deps, data.response_url, message);
    return ok();
  }
  const submission = ViewSubmission.safeParse(payload);
  if (submission.success && submission.data.view.callback_id === MODAL_ID) {
    return submitIssue(deps, submission.data);
  }
  return ok();
}
