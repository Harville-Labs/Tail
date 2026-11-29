import { IntegrationId } from '@tail/domain';
import { CreateIntegrationInput, parseInput } from '@tail/server/services';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, parent }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const { services, config } = await runtime();
  const integrations = await orHttpError(services.integrations.list(actor, project.id));
  return {
    integrations: await Promise.all(
      integrations.map(async (integration) => ({
        ...integration,
        webhookUrl: `${config.origin}/webhooks/${integration.provider}/${integration.id}`,
        webhookSecret: await orHttpError(
          services.integrations.webhookSecret(actor, integration.id),
        ),
      })),
    ),
  };
};

function integrationId(form: FormData) {
  return IntegrationId.parse(formText(form, 'id'));
}

export const actions: Actions = {
  create: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = {
      provider: formText(form, 'provider'),
      repo: formText(form, 'repo'),
      baseUrl: formText(form, 'baseUrl'),
    };
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      await services.integrations.create(actor, project.id, {
        provider: parseInput(CreateIntegrationInput.shape.provider, values.provider),
        repo: values.repo,
        token: formText(form, 'token'),
        pushNewIssues: formText(form, 'pushNewIssues') === 'on',
        ...(values.baseUrl.trim() && { baseUrl: values.baseUrl.trim() }),
      });
    } catch (caught) {
      return failAction(caught, values);
    }
    return { created: true };
  },

  update: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const token = formText(form, 'token').trim();
    const { services } = await runtime();
    try {
      await services.integrations.update(actor, integrationId(form), {
        pushNewIssues: formText(form, 'pushNewIssues') === 'on',
        status: formText(form, 'paused') === 'on' ? 'paused' : 'active',
        ...(token && { token }),
      });
    } catch (caught) {
      return failAction(caught, { provider: '', repo: '', baseUrl: '' });
    }
    return { updated: true };
  },

  remove: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const { services } = await runtime();
    try {
      await services.integrations.remove(actor, integrationId(form));
    } catch (caught) {
      return failAction(caught, { provider: '', repo: '', baseUrl: '' });
    }
    return { removed: true };
  },
};
