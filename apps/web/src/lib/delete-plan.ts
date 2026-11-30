import { PROVIDER_LABELS } from '@tail/domain';

/** One synced copy and what deleting its Tail issue does to it, as the server plans it. */
export type PlannedCopy = {
  issueKey: string;
  provider: 'github' | 'gitlab';
  repo: string;
  externalNumber: number | null;
  outcome: 'delete' | 'close';
  waits: boolean;
};

/** What Tail calls itself to each provider: GitHub sees an app, GitLab a token. */
const WHO = { github: 'the Tail app', gitlab: 'Tail’s token' } as const;
/** GitHub closes an issue with a reason; GitLab has none. */
const CLOSES = { github: 'closes it as not planned', gitlab: 'closes it' } as const;
const CLOSED = { github: 'closed as not planned', gitlab: 'closed' } as const;

/**
 * The confirm dialog's line for one copy: that it is deleted, what happens if the provider
 * refuses, and when sync is paused, that it waits. `withKey` names the Tail issue, for lists
 * covering several.
 */
export function describeCopy(copy: PlannedCopy, withKey = false): string {
  const name = PROVIDER_LABELS[copy.provider];
  const who = WHO[copy.provider];
  const ref = copy.externalNumber === null ? copy.repo : `${copy.repo}#${copy.externalNumber}`;
  const line =
    copy.outcome === 'delete'
      ? `Deletes ${ref} on ${name}. If ${name} refuses ${who}, Tail ${CLOSES[copy.provider]} with a comment instead.`
      : `${name} does not let ${who} delete issues, so ${ref} will be ${CLOSED[copy.provider]} with a comment.`;
  const waits = copy.waits
    ? ` Sync with ${copy.repo} is paused or stopped, so this happens once it resumes.`
    : '';
  return `${withKey ? `${copy.issueKey}: ` : ''}${line}${waits}`;
}
