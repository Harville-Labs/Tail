import { NotificationChannelId, type NotificationEvent } from '@tail/domain';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

const EVENTS: { value: NotificationEvent; label: string }[] = [
  { value: 'issue.created_from_intake', label: 'Feedback arrives from a form' },
  { value: 'issue.created', label: 'Any other issue is created' },
  { value: 'issue.status_changed', label: 'An issue changes status' },
  { value: 'issue.synced', label: 'An issue is linked to GitHub' },
];

const chosenEvents = (form: FormData) =>
  EVENTS.filter((e) => formText(form, `event:${e.value}`) === 'on').map((e) => e.value);

export const load: PageServerLoad = async ({ locals, url, parent }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const { services, config } = await runtime();
  const [workspaces, channels] = await Promise.all([
    orHttpError(services.chat.listWorkspaces(actor, project.id)),
    orHttpError(services.notificationChannels.list(actor, project.id)),
  ]);
  return {
    slackEnabled: config.slack !== null,
    installUrl: `/integrations/slack/oauth?project=${project.key}`,
    workspaces: workspaces.filter((w) => w.provider === 'slack'),
    channels,
    events: EVENTS,
    outcome: url.searchParams.get('slack'),
  };
};

export const actions: Actions = {
  add: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = {
      workspaceId: formText(form, 'workspaceId'),
      channelId: formText(form, 'channelId'),
    };
    const events = chosenEvents(form);
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      await services.notificationChannels.add(actor, project.id, {
        provider: 'slack',
        workspaceId: values.workspaceId,
        channelId: values.channelId,
        events,
      });
    } catch (caught) {
      return failAction(caught, values);
    }
    return { added: true };
  },

  addDiscord: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      await services.notificationChannels.add(actor, project.id, {
        provider: 'discord',
        webhookUrl: formText(form, 'webhookUrl'),
        events: chosenEvents(form),
      });
    } catch (caught) {
      return failAction(caught, { workspaceId: '', channelId: '' });
    }
    return { added: true };
  },

  remove: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const { services } = await runtime();
    try {
      await services.notificationChannels.remove(
        actor,
        NotificationChannelId.parse(formText(form, 'id')),
      );
    } catch (caught) {
      return failAction(caught, { workspaceId: '', channelId: '' });
    }
    return { removed: true };
  },
};
