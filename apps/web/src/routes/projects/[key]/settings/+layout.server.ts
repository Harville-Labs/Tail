import { error } from '@sveltejs/kit';
import { allowed } from '#lib/access.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ parent }) => {
  const { project } = await parent();
  if (!allowed(project.role, 'label.manage')) {
    error(403, 'Project settings are for maintainers and owners.');
  }
};
