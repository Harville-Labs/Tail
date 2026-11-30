import { z } from 'zod';

export type Candidate = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  invited: boolean;
};

export type MemberOption =
  | { kind: 'person'; id: string; email: string; candidate: Candidate }
  | { kind: 'invite'; id: 'invite'; email: string; resend: boolean };

export type MemberChoices = {
  options: MemberOption[];
  /** Shown instead of an invite option when a typed email can't be invited. */
  note: string | null;
};

const Email = z.email();

/**
 * The picker's options: the people found, then an invite for a typed email that matches no one.
 * Without SMTP there is no invite option, only a note saying why.
 */
export function memberChoices(
  query: string,
  candidates: readonly Candidate[],
  { mailEnabled, invitedEmails }: { mailEnabled: boolean; invitedEmails: readonly string[] },
): MemberChoices {
  const options: MemberOption[] = candidates.map((candidate) => ({
    kind: 'person',
    id: `person-${candidate.id}`,
    email: candidate.email,
    candidate,
  }));
  const email = query.trim().toLowerCase();
  const typedEmail = Email.safeParse(email).success;
  if (!typedEmail || candidates.some((c) => c.email.toLowerCase() === email)) {
    return { options, note: null };
  }
  if (!mailEnabled) {
    return {
      options,
      note: `No one has signed up with ${email}. Inviting by email needs SMTP, which this Tail instance doesn't have, so ask them to create an account first.`,
    };
  }
  options.push({ kind: 'invite', id: 'invite', email, resend: invitedEmails.includes(email) });
  return { options, note: null };
}

/** A picture only from this server: loading one from elsewhere would tell that host who looked. */
export function localImage(image: string | null): string | undefined {
  return image?.startsWith('/') && !image.startsWith('//') ? image : undefined;
}
