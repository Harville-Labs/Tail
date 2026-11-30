import { authenticate, type Handler } from './resources.ts';

/** The caller's linked GitHub and GitLab accounts. Linking happens in the web app only. */
export const listMyAccounts: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const links = await services.accountLinks.listMine(actor);
  return Response.json({
    accounts: links.map(({ userId: _, ...link }) => link),
  });
};
