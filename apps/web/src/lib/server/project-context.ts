import { requireSession } from "./guards.ts";
import { runtime } from "./runtime.ts";

/** What a form action on a project page needs: who asks, the services, and the project they named. */
export async function projectContext(locals: App.Locals, url: URL, key: string) {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { actor, services, project: await services.projects.getByKey(actor, key) };
}
