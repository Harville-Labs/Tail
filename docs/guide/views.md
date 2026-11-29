# Saved views

A saved view is a named set of filters and a sort for the issue list, the board, or My issues. Open it from **Views**, at the start of the search row, and the page shows what it saved.

## Save a view

1. Set the filters and sort you want.
2. Open **Views** and choose **Save view…**.
3. Name it. To show it to everyone in the project, check **Share with everyone in the project**.

A view belongs to the page you saved it on: list views appear on the list, board views on the board. My issues views are your own and span every project you belong to; they can't be shared. Opening a My issues view keeps the tab you are on.

## The active view

While a view is open, its name shows above the filters, and the URL carries `view=` with its id, so a link opens the same view. Change a filter and the view shows as **Modified**, with two buttons:

- **Update** saves the current filters into the view. Only someone who may manage the view sees it.
- **Save as new** saves them as a new view and leaves the old one as it was.

From the **Views** menu you can also **Rename…** or **Delete view…** the open view, and **Reset to no filters** clears every filter and closes the view.

## Who can do what

| Action                       | Personal view                              | Shared view                                             |
| ---------------------------- | ------------------------------------------ | ------------------------------------------------------- |
| See it                       | Its owner                                  | Every member of the project                             |
| Save, update, rename, delete | Its owner, with read access to the project | Owners, maintainers, and members (`view.manage_shared`) |

Reporters and viewers can save personal views and open shared ones, but can't change shared ones. A read-only API token can list views but not save them. Names are unique on a page among the views you see, ignoring case.

## What a view stores

A view stores the page's URL query string, such as `priority=urgent&type=bug`, not a fixed set of fields. Tail checks the filters it knows when you save, and refuses a value it would ignore, like `priority=huge`. Parameters it doesn't know are kept as they are. A filter added in a later version works in a view without any change to views, and a view saved by a newer version still opens in an older one, which ignores the filter it doesn't know.

Views are in the [REST API](../api.md#saved-views) and the [MCP server](../mcp.md).
