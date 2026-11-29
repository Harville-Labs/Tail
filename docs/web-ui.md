# Web UI

The web app lives in `apps/web/src/routes`. Pages arrange components from `apps/web/src/lib/components`; filtering, board moves, activity text, shortcuts, and form parsing are pure functions in `apps/web/src/lib/*.ts` with tests beside them. Components come from `@sivir-ui/svelte` and are restyled only through tokens in `apps/web/src/app.css`.

## Pages

| Path                     | What it shows                                                                                                                                                                                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/projects`              | Every project you belong to (all of them for an instance admin).                                                                                                                                                                                                                                           |
| `/projects/KEY`          | The issue list. Filters for open or closed, status, priority, type, assignee, label, and text live in the URL, so a filtered view can be bookmarked or shared.                                                                                                                                             |
| `/projects/KEY/board`    | One column per status. Drag a card, focus it and press Shift with the left or right arrow, or use its Move menu. The move shows at once and is undone if the server refuses it; if someone else changed the issue first, the board reloads and says so.                                                    |
| `/projects/KEY/triage`   | Issues in `triage`, including feedback from intake forms, with Accept (to Backlog) and Cancel, each undoable from the toast.                                                                                                                                                                               |
| `/projects/KEY/issues/N` | Title and description edit in place; status, priority, type, assignee, and labels save as you pick them; comments and activity from issue events; linked GitHub or GitLab issues, and linked pull or merge requests with their state. An edit made against an old version is refused with a Reload action. |
| `/projects/KEY/settings` | General, Members and roles, Labels, Intake keys, and Integrations. Maintainers and owners see it; only owners change the name, description, and members.                                                                                                                                                   |
| `/settings/tokens`       | Your API tokens. A new token is shown once.                                                                                                                                                                                                                                                                |
| `/admin`                 | Instance admins see every user and change their instance role. Tail keeps at least one admin. The Sign-in tab (`/admin/sign-in`) shows the configured sign-in methods.                                                                                                                                     |

## Keyboard

| Keys                      | Action                                              |
| ------------------------- | --------------------------------------------------- |
| `c`                       | New issue, in the current project when there is one |
| `/`                       | Search issues                                       |
| `g` then `i`, `b`, or `t` | Go to the issue list, board, or triage              |
| `?`                       | Show the shortcuts                                  |
| Shift + arrow             | Move the focused board card one column              |

Shortcuts are off while you type in a field or a menu is open.

## Markdown

Issue bodies and comments render with Sivir's `Markdown` component. It parses with `marked` and builds Svelte elements from the tokens, never `innerHTML`, so raw HTML in an issue shows as text. Links keep only `http`, `https`, and `mailto` URLs, and images load only from Tail's own origin.

The description and comment editors take attachments by paste, drag and drop, or the **Attach files** button. Each file uploads at once and its Markdown goes in at the cursor: an image embeds, anything else links. Videos play under the text they belong to, and other files are listed as downloads.

## Theme

The user menu offers System, Light, and Dark. The choice is kept in the browser's local storage, and a small script in `app.html` applies it before the first paint.

Both themes use one blue primary for buttons, links, the selected sidebar item and tab, and focus rings, over blue-tinted neutrals. Status colors use other hues (orange triage, violet in progress, teal in review, green done) so none reads as the primary. Every text color in `app.css` has at least 4.5:1 contrast against the backgrounds it sits on.
