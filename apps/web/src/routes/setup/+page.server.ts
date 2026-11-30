import { redirect } from '@sveltejs/kit';
import { ServiceError } from '@tail/server/services';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { welcomePath } from '#lib/welcome.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  if (actor.instanceRole !== 'admin') redirect(303, '/projects');
  const { services } = await runtime();
  const provider = url.searchParams.get('provider');
  const app = await services.githubApp.available();
  const installations = app ? await orHttpError(services.githubApp.installations(actor, null)) : [];
  const chosen = Number(url.searchParams.get('installation')) || null;
  const installation = installations.find((i) => i.installationId === chosen) ?? null;
  let repositories: { fullName: string; private: boolean }[] = [];
  let problem: string | null = null;
  if (installation) {
    try {
      repositories = await services.githubApp.repositories(
        actor,
        null,
        installation.installationId,
      );
    } catch (caught) {
      if (!(caught instanceof ServiceError)) throw caught;
      problem = caught.message;
    }
  }
  const projects = await orHttpError(services.projects.list(actor, { includeArchived: true }));
  return {
    provider: provider === 'github' || provider === 'gitlab' ? provider : null,
    app,
    installations,
    installation,
    repositories,
    problem,
    installUrl: app ? await orHttpError(services.githubApp.installUrl(actor, null)) : null,
    takenKeys: projects.map((project) => project.key),
  };
};

export const actions: Actions = {
  startApp: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const organization =
      formText(form, 'owner') === 'organization' ? formText(form, 'organization').trim() : '';
    const webUrl = formText(form, 'webUrl').trim();
    const { services } = await runtime();
    try {
      const prepared = await services.githubApp.startManifest(actor, {
        returnTo: 'setup',
        ...(organization && { organization }),
        ...(webUrl && { webUrl }),
      });
      return { prepared };
    } catch (caught) {
      return failAction(caught, {});
    }
  },

  checkGitLab: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const baseUrl = formText(form, 'baseUrl').trim();
    const { services } = await runtime();
    try {
      const account = await services.integrations.checkGitLab(actor, null, {
        token: formText(form, 'token'),
        ...(baseUrl && { baseUrl }),
      });
      return { account };
    } catch (caught) {
      return failAction(caught, {});
    }
  },

  finish: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const repos = form.getAll('repo').filter((value) => typeof value === 'string');
    const provider = formText(form, 'provider');
    const baseUrl = formText(form, 'baseUrl').trim();
    const { services } = await runtime();
    let key: string;
    try {
      const { project, connectError } = await services.setup.finish(actor, {
        name: formText(form, 'name'),
        key: formText(form, 'key'),
        connect:
          provider === 'github'
            ? { provider, installationId: Number(formText(form, 'installationId')), repos }
            : provider === 'gitlab'
              ? { provider, token: formText(form, 'token'), repos, ...(baseUrl && { baseUrl }) }
              : null,
      });
      if (connectError) return { created: project.key, connectError };
      key = project.key;
    } catch (caught) {
      return failAction(caught, {});
    }
    redirect(303, welcomePath(`/projects/${key}`));
  },

  skip: async ({ locals, url }) => {
    const actor = requireSession(locals, url);
    const { services } = await runtime();
    try {
      await services.setup.dismiss(actor);
    } catch (caught) {
      return failAction(caught, {});
    }
    redirect(303, '/projects');
  },
};
