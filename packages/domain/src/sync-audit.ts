/** What sync removed or refused in Tail or on a provider, kept after the thing itself is gone. */
export const SYNC_AUDIT_KINDS = [
  'issue.deleted',
  'issue.transferred',
  'issue.delete_refused',
  'comment.delete_refused',
  'milestone.deleted',
  'label.deleted',
] as const;
export type SyncAuditKind = (typeof SYNC_AUDIT_KINDS)[number];
