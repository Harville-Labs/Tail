import { accountLinkService } from './account-links.ts';
import { accountPromptService } from './account-prompt.ts';
import { alertSettingsService } from './alert-settings.ts';
import { apiTokenService } from './api-tokens.ts';
import { attachmentService } from './attachments.ts';
import { bulkService } from './bulk.ts';
import { chatService } from './chat.ts';
import { commentService } from './comments.ts';
import type { ServiceContext } from './context.ts';
import { cycleService } from './cycles.ts';
import { eventService } from './events.ts';
import { externalLinkService } from './external-links.ts';
import { githubAppService } from './github-app.ts';
import { githubAppChecklistService } from './github-app-checklist.ts';
import { inboxService } from './inbox.ts';
import { intakeKeyService } from './intake-keys.ts';
import { integrationService } from './integrations.ts';
import { inviteService } from './invites.ts';
import { issueService } from './issues.ts';
import { labelService } from './labels.ts';
import { liveService } from './live.ts';
import { membershipService } from './memberships.ts';
import { milestoneService } from './milestones.ts';
import { myIssueService } from './my-issues.ts';
import { notificationChannelService } from './notifications.ts';
import { projectService } from './projects.ts';
import { relationService } from './relations.ts';
import { reportService } from './reports.ts';
import { repositoryService } from './repositories.ts';
import { setupService } from './setup.ts';
import { signInMethodService } from './sign-in-methods.ts';
import { statusService } from './statuses.ts';
import { syncAuditService } from './sync-audit.ts';
import { templateImportService } from './template-import.ts';
import { templateService } from './templates.ts';
import { userService } from './users.ts';
import { viewService } from './views.ts';

export function createServices(ctx: ServiceContext) {
  const memberships = membershipService(ctx);
  const projects = projectService(ctx);
  const integrations = integrationService(ctx);
  const githubApp = githubAppService(ctx);
  const issues = issueService(ctx);
  return {
    projects,
    memberships,
    invites: inviteService(ctx, memberships),
    alertSettings: alertSettingsService(ctx),
    issues,
    bulk: bulkService(ctx),
    views: viewService(ctx),
    relations: relationService(ctx, issues),
    comments: commentService(ctx),
    attachments: attachmentService(ctx),
    labels: labelService(ctx),
    statuses: statusService(ctx),
    milestones: milestoneService(ctx),
    templates: templateService(ctx),
    templateImport: templateImportService(ctx),
    cycles: cycleService(ctx),
    reports: reportService(ctx),
    live: liveService(ctx),
    inbox: inboxService(ctx),
    myIssues: myIssueService(ctx),
    events: eventService(ctx),
    externalLinks: externalLinkService(ctx),
    apiTokens: apiTokenService(ctx),
    intakeKeys: intakeKeyService(ctx),
    integrations,
    syncAudit: syncAuditService(ctx),
    githubApp,
    githubAppChecklist: githubAppChecklistService(ctx),
    setup: setupService(ctx, { projects, integrations, githubApp }),
    repositories: repositoryService(ctx),
    signInMethods: signInMethodService(ctx),
    users: userService(ctx),
    accountLinks: accountLinkService(ctx),
    accountPrompt: accountPromptService(ctx),
    chat: chatService(ctx),
    notificationChannels: notificationChannelService(ctx),
  };
}

export type Services = ReturnType<typeof createServices>;

export * from './account-links.ts';
export * from './account-prompt.ts';
export * from './alert-settings.ts';
export * from './api-tokens.ts';
export * from './attachments.ts';
export * from './bulk.ts';
export * from './chat.ts';
export * from './comments.ts';
export type { ServiceContext } from './context.ts';
export * from './cycles.ts';
export type { DeletePlan, DeletePlanCopy } from './delete-plan.ts';
export * from './errors.ts';
export * from './events.ts';
export * from './external-links.ts';
export * from './github-app.ts';
export * from './github-app-checklist.ts';
export * from './github-app-model.ts';
export * from './inbox.ts';
export * from './intake-keys.ts';
export * from './integrations.ts';
export * from './invites.ts';
export type { IssueLink, IssueView, UserRef } from './issue-view.ts';
export * from './issues.ts';
export * from './labels.ts';
export * from './live.ts';
export * from './memberships.ts';
export * from './milestones.ts';
export * from './my-issues.ts';
export * from './notifications.ts';
export * from './projects.ts';
export * from './relations.ts';
export * from './reports.ts';
export * from './repositories.ts';
export * from './setup.ts';
export * from './sign-in-methods.ts';
export * from './statuses.ts';
export * from './sync-audit.ts';
export type { NewExternalLink } from './sync-links.ts';
export * from './template-import.ts';
export * from './templates.ts';
export { promoteFirstUser, type UserView } from './users.ts';
export * from './views.ts';
