# Linked accounts

Link your GitHub and GitLab accounts so that issues assigned to you in Tail are assigned to you there, and the reverse. Sync maps people only through accounts they have proved are theirs, or that an instance admin linked. It never matches people by email or name. Tail keeps only your username and, for GitHub, your account's id.

## When Tail asks you to link

After you sign in, with a password or your organization's single sign-on, Tail checks whether a project you belong to syncs with a GitHub or GitLab you haven't linked. If so, it shows **Link your accounts** once, before the page you were going to. Joining a project from an invite and finishing first-run setup end on the same step.

- **Link with GitHub** or **Link with GitLab** links the account there and brings you back to the step, which shows **Linked as @username**.
- **Continue** appears once everything listed is linked, and takes you where you were going, such as the issue a link pointed to.
- **Skip for now** takes you there without linking. Tail doesn't ask again until a GitHub or GitLab you haven't linked starts to matter to you, for example when you join a project that syncs with another GitLab.

Linking is never required to use Tail. You can link or unlink at any time from **Linked accounts**.

When an issue is assigned on GitHub or GitLab to someone Tail can't match and you haven't linked that provider, the issue shows **Link your GitHub account to see if this is you** under the assignee. **Dismiss** hides that hint on every issue.

## Where to link

Choose **Linked accounts** in the user menu (`/settings/account`). The page offers GitHub when the instance has a [GitHub App](../integrations/github.md), and each GitLab that a project's integration uses. With neither, there is nothing to link.

## Link your GitHub account

1. Choose **Link with GitHub**.
2. Sign in on GitHub if asked, and authorize the Tail app. Do it within 10 minutes.
3. GitHub sends you back to **Linked accounts**, which says "Linked your GitHub account."

Tail reads your GitHub username and id once and discards GitHub's sign-in token. **Link a different GitHub account** replaces the link.

If the page says **Your admin needs to finish setting up the GitHub App**, the instance's GitHub App doesn't have Tail's redirect URI yet, and GitHub would refuse the sign-in. Instance admins see what to change instead of the button; see [Updating an older app](../integrations/github.md#updating-an-older-app).

## Link your GitLab account

GitLab has no sign-in Tail can use here, so you prove the account with a code in your GitLab status. GitLab shows statuses publicly, so Tail reads it without a token.

1. Under **GitLab**, pick the GitLab if there are several, type your GitLab username, and choose **Get a code**.
2. On GitLab, set your status message to include the code. The page links to your GitLab profile settings.
3. Back in Tail, choose **Verify @username** within 30 minutes.
4. Tail says "Linked @username on GitLab." Clear the code from your status.

If the code isn't in your status, Tail says so and you can press **Verify** again.

## What a link does

- **Assigning you in Tail** assigns your linked account on each synced copy, when the repository lets that account be assigned: on GitHub, someone GitHub allows as an assignee; on GitLab, a member of the project.
- **Assigning your linked account on GitHub or GitLab** makes you the Tail assignee, when you are a member of the Tail project.
- **A new link** updates the synced issues it affects.
- **Each account links to one Tail user.** Linking an account another user already linked fails, and an instance admin can remove the other link.

Tail keeps one assignee per issue. Other people assigned on GitHub or GitLab show on the issue, read-only. See [Assignees on GitHub and GitLab](issues.md#assignees-on-github-and-gitlab).

## Unlink

Choose **Unlink** next to the account and confirm. Sync stops mapping that account's assignments to you. Issues keep their assignees on both sides: an issue assigned to you in Tail stays assigned to the account on GitHub or GitLab, and Tail lists the account as assigned there.

## Links set by instance admins

An instance admin can set or remove anyone's links in **Instance admin → Users**, under the person's **Linked accounts**. The admin types the username, which replaces any account the user linked on that GitHub or GitLab. A link an admin sets skips the user's own proof, so the admin checks the username with them first. Accounts linked this way show **Set by an instance admin**.
