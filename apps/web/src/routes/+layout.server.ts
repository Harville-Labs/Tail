import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => ({
  user: locals.session ? { name: locals.session.name, email: locals.session.email } : null,
});
