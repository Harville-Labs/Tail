import {
  ACCOUNT_VERIFICATIONS,
  ALERT_DELIVERIES,
  ALERT_LEVELS,
  CHAT_PROVIDERS,
  IMPORT_SCOPES,
  INSTANCE_ROLES,
  ISSUE_PRIORITIES,
  ISSUE_TYPES,
  MILESTONE_STATES,
  PROJECT_ROLES,
  PULL_REQUEST_STATES,
  RELATION_KINDS,
  SOURCES,
  STATUS_CATEGORIES,
  SYNC_AUDIT_KINDS,
  VIEW_PAGES,
} from '@tail/domain';
import { pgEnum } from 'drizzle-orm/pg-core';

export const instanceRole = pgEnum('instance_role', INSTANCE_ROLES);
export const projectRole = pgEnum('project_role', PROJECT_ROLES);
export const statusCategory = pgEnum('status_category', STATUS_CATEGORIES);
export const issuePriority = pgEnum('issue_priority', ISSUE_PRIORITIES);
export const issueType = pgEnum('issue_type', ISSUE_TYPES);
export const source = pgEnum('source', SOURCES);
export const provider = pgEnum('provider', ['github', 'gitlab']);
export const integrationStatus = pgEnum('integration_status', ['active', 'paused', 'error']);
export const externalLinkKind = pgEnum('external_link_kind', ['issue', 'comment', 'pull_request']);
export const pullRequestState = pgEnum('pull_request_state', PULL_REQUEST_STATES);
export const chatProvider = pgEnum('chat_provider', CHAT_PROVIDERS);
export const alertLevel = pgEnum('alert_level', ALERT_LEVELS);
export const alertDelivery = pgEnum('alert_delivery', ALERT_DELIVERIES);
export const milestoneState = pgEnum('milestone_state', MILESTONE_STATES);
export const importScope = pgEnum('import_scope', IMPORT_SCOPES);
export const relationKind = pgEnum('relation_kind', RELATION_KINDS);
export const viewPage = pgEnum('view_page', VIEW_PAGES);
export const syncAuditKind = pgEnum('sync_audit_kind', SYNC_AUDIT_KINDS);
export const accountVerification = pgEnum('account_verification', ACCOUNT_VERIFICATIONS);
