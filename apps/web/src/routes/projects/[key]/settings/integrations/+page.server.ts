import { ImportScope, IntegrationId } from '@tail/domain';
import { parseInput, ServiceError } from '@tail/server/services';
import { openChecklist } from '#lib/server/account-link-actions.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, parent }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const { services } = await runtime();
  const integrations = await orHttpError(services.integrations.list(actor, project.id));
  const app = await services.githubApp.available();
  const installations = app
    ? await orHttpError(services.githubApp.installations(actor, project.id))
    : [];
  return {
    integrations: await Promise.all(
      integrations.map(async (integration) => ({
        ...integration,
        webhookSecret: await orHttpError(
          services.integrations.webhookSecret(actor, integration.id),
        ),
        deletedBySync: await orHttpError(services.syncAudit.list(actor, integration.id)),
      })),
    ),
    app,
    isAdmin: actor.instanceRole === 'admin',
    appNeedsUpdate:
      app !== null &&
      integrations.some((integration) => integration.provider === 'github') &&
      (await orHttpError(openChecklist(locals))) !== null,
    installUrl: app ? await orHttpError(services.githubApp.installUrl(actor, project.id)) : null,
    installations: await Promise.all(
      installations.map(async (installation) => {
        try {
          const repositories = await services.githubApp.repositories(
            actor,
            project.id,
            installation.installationId,
          );
          return { ...installation, repositories, problem: null };
        } catch (caught) {
          if (!(caught instanceof ServiceError)) throw caught;
          return { ...installation, repositories: [], problem: caught.message };
        }
      }),
    ),
  };
};

const NO_VALUES = { repo: '', baseUrl: '', importScope: '', importSince: '' };

function integrationId(form: FormData) {
  return IntegrationId.parse(formText(form, 'id'));
}

function importOptions(form: FormData) {
  const importSince = formText(form, 'importSince');
  return {
    pushNewIssues: formText(form, 'pushNewIssues') === 'on',
    importScope: parseInput(ImportScope, formText(form, 'importScope') || 'open'),
    ...(importSince && { importSince }),
  };
}

export const actions: Actions = {
  connectGitHub: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      const connected = await services.githubApp.connect(actor, project.id, {
        installationId: Number(formText(form, 'installationId')),
        repos: form.getAll('repo').filter((value) => typeof value === 'string'),
        options: importOptions(form),
      });
      return { connected: connected.map((integration) => integration.repo) };
    } catch (caught) {
      return failAction(caught, NO_VALUES);
    }
  },

  checkGitLab: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const baseUrl = formText(form, 'baseUrl').trim();
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      const account = await services.integrations.checkGitLab(actor, project.id, {
        token: formText(form, 'token'),
        ...(baseUrl && { baseUrl }),
      });
      return { account };
    } catch (caught) {
      return failAction(caught, { ...NO_VALUES, baseUrl });
    }
  },

  create: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = {
      repo: formText(form, 'repo'),
      baseUrl: formText(form, 'baseUrl'),
      importScope: formText(form, 'importScope'),
      importSince: formText(form, 'importSince'),
    };
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      const { integration } = await services.integrations.create(actor, project.id, {
        provider: 'gitlab',
        repo: values.repo,
        token: formText(form, 'token'),
        ...importOptions(form),
        ...(values.baseUrl.trim() && { baseUrl: values.baseUrl.trim() }),
      });
      const webhook = await services.integrations.ensureWebhook(actor, integration.id);
      return { created: integration.repo, webhook };
    } catch (caught) {
      return failAction(caught, values);
    }
  },

  update: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const token = formText(form, 'token').trim();
    const { services } = await runtime();
    try {
      const id = integrationId(form);
      await services.integrations.update(actor, id, {
        pushNewIssues: formText(form, 'pushNewIssues') === 'on',
        status: formText(form, 'paused') === 'on' ? 'paused' : 'active',
        ...(token && { token }),
      });
      if (!token) return { updated: true };
      return { updated: true, webhook: await services.integrations.ensureWebhook(actor, id) };
    } catch (caught) {
      return failAction(caught, NO_VALUES);
    }
  },

  resume: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const { services } = await runtime();
    try {
      const id = integrationId(form);
      await services.integrations.resume(actor, id);
      return { resumed: true, webhook: await services.integrations.ensureWebhook(actor, id) };
    } catch (caught) {
      return failAction(caught, NO_VALUES);
    }
  },

  resync: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const { services } = await runtime();
    try {
      await services.integrations.resync(actor, integrationId(form), {
        full: formText(form, 'full') === 'true',
      });
    } catch (caught) {
      return failAction(caught, NO_VALUES);
    }
    return { resynced: true };
  },

  remove: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const { services } = await runtime();
    try {
      await services.integrations.remove(actor, integrationId(form));
    } catch (caught) {
      return failAction(caught, NO_VALUES);
    }
    return { removed: true };
  },
};
