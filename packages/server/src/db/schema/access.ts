import type { IntakeKeyId, LabelId, ProjectId } from '@tail/domain';
import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id } from './columns.ts';
import { projects } from './projects.ts';

export const intakeKeys = pgTable(
  'intake_keys',
  {
    id: id().$type<IntakeKeyId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    publicKey: text('public_key').notNull().unique(),
    allowedOrigins: text('allowed_origins').array().notNull().default([]),
    defaultLabelIds: uuid('default_label_ids').array().$type<LabelId[]>().notNull().default([]),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('intake_keys_project_idx').on(t.projectId)],
);
