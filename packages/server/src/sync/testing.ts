import type { Actor, IntegrationId, IssueId } from "@tail/domain";
import { and, eq } from "drizzle-orm";
import { externalLinks } from "../db/schema/index.ts";
import type { TestDb } from "../testing.ts";
import type { Sync } from "./index.ts";

/** Runs queued pushes, and the pushes they queue, the way the worker would. */
export async function drainPushes(env: TestDb, sync: Sync): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    const queued = await env.jobs.boss.findJobs("sync.push-issue");
    if (queued.length === 0) return;
    await env.jobs.boss.deleteAllJobs();
    for (const job of queued) await sync.pushIssue(job.data as { issueId: IssueId });
  }
  throw new Error("Pushes kept queueing more pushes.");
}

/** The Tail issue that a sync made for the provider's issue `externalId`. */
export async function importedIssue(
  env: TestDb,
  reader: Actor,
  remote: { integrationId: IntegrationId; externalId: string },
) {
  const [link] = await env.db
    .select()
    .from(externalLinks)
    .where(and(
      eq(externalLinks.integrationId, remote.integrationId),
      eq(externalLinks.externalId, remote.externalId),
    ));
  if (!link?.issueId) throw new Error(`No link for ${remote.externalId}.`);
  return env.services.issues.get(reader, link.issueId);
}
