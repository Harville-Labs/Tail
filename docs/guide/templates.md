# Issue templates

Templates give new issues a starting point, such as a bug report with steps to reproduce or a feature request that asks what problem it solves. Each project keeps its own templates.

## What a template holds

| Field            | What it does                                                                          |
| ---------------- | ------------------------------------------------------------------------------------- |
| **Name**         | What people pick when they open an issue. Unique in the project, ignoring case.       |
| **Description**  | One line under the name, saying when to use it.                                       |
| **Title prefix** | Text the title starts with, like `[Bug] `. Optional.                                  |
| **Body**         | Markdown the description starts with.                                                 |
| **Type**         | Optional. Without it, new issues are tasks.                                           |
| **Priority**     | Optional. Without it, new issues have no priority.                                    |
| **Status**       | Optional. Without it, new issues start in the project's triage status.                |
| **Labels**       | Optional. Labels deleted later are dropped from new issues; the template still works. |

## Open an issue from a template

When a project has templates, **New issue** first asks what to start from: **Blank issue** or one of the templates. Use the arrow keys to move between them and ++enter++ to continue, or click **Continue**.

The form then shows the template's title prefix, body, type, priority, status, and labels, along with the usual repository choice. Change anything before you choose **Create issue**. **Change template** goes back to the choice.

Members, maintainers, and owners see the type, priority, status, and label fields. Reporters don't, but their issues still get the template's settings, because a maintainer chose them.

Tail records which template an issue came from. Deleting a template keeps its issues as they are and clears that record.

## Manage templates

Maintainers and owners manage templates in **Settings → Templates**.

- **Add template** opens the editor. The body shows a live Markdown preview beside it.
- **Edit** changes a template. Issues already opened from it don't change.
- **Reorder** shows the templates in a list you can drag, or move with the keyboard: focus a template, press ++space++, move it with ++up++ and ++down++, and press ++space++ again. **Done reordering** returns to the list. New issues offer templates in this order.
- **Archive** hides a template from new issues. Archived templates are listed under **Archived**, where **Restore** brings one back and **Delete** removes it.

## Import from GitHub or GitLab

A project that syncs with a repository can copy that repository's templates. In **Settings → Templates**, choose **Import from GitHub** (or **Import from GitLab**, or **Import from a repository** when the project has both). Tail reads each connected repository and lists what it finds:

- **GitHub**: the Markdown templates in `.github/ISSUE_TEMPLATE`. Their front matter gives the name (`name`), description (`about`), title prefix (`title`), and labels (`labels`). `config.yml` configures GitHub's chooser and is skipped.
- **GitHub issue forms**: the `.yml` files in the same folder. Tail has no form fields, so each form becomes a Markdown body. Every field turns into a `###` heading with its description, dropdown choices become a list, checkboxes become a task list, and Markdown blocks are kept. Required fields and validation are not kept.
- **GitLab**: the Markdown files in `.gitlab/issue_templates`, named after the file. GitLab templates have no front matter, and quick actions like `/label ~bug` stay in the body as written.

Tick the templates to import and choose **Import**. Labels match the project's labels by name, ignoring case. A label the project doesn't have is left off, unless you tick **Create the labels this project doesn't have**. A template whose name the project already has is skipped. A file Tail can't read, such as front matter that isn't valid YAML, is listed with the reason.

Importing copies the templates once. Later changes in the repository don't reach Tail; import again under a new name, or edit the template in Tail.

Reading templates needs more access than sync: on GitHub, the Tail GitHub App's **Contents** read permission; on GitLab, a token that can read the repository. If it's missing, the import page says so for that repository. See [GitHub](../integrations/github.md#import-issue-templates) and [GitLab](../integrations/gitlab.md#import-issue-templates).

## From the API and MCP

`GET /api/v1/projects/{key}/templates` lists a project's templates, and `POST /api/v1/projects/{key}/issues` takes a `templateId`. See the [REST API](../api.md#templates). Over MCP, `list_templates` lists them, `create_issue` takes a `template` name, and a maintainer manages them with `create_template`, `update_template`, `delete_template`, and `import_templates`. See [MCP](../mcp.md).
