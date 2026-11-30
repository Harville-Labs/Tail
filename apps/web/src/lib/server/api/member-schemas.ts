import { PeopleQuery, UserId } from '@tail/domain';
import { z } from 'zod';
import 'zod-openapi';

export const MemberCandidatesQuery = z.object({
  q: PeopleQuery.default('').meta({
    description:
      'Words to match against name and email, fuzzily and ignoring case. Empty lists the most recently active people.',
  }),
});

export const MemberCandidate = z
  .object({
    id: UserId,
    name: z.string(),
    email: z.string(),
    image: z
      .string()
      .nullable()
      .meta({ description: 'The avatar URL from their sign-in, if any.' }),
    invited: z.boolean().meta({ description: 'An invite to this project is waiting for them.' }),
  })
  .meta({ id: 'MemberCandidate' });

export const MemberCandidateList = z.object({
  candidates: z
    .array(MemberCandidate)
    .meta({ description: 'At most 20, best match first. Current members are left out.' }),
});
