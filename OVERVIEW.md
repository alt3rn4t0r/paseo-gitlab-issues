# GitLab issues

Read your GitLab issues inside Paseo, move them across a board and hand them to an agent in two clicks. Works with gitlab.com and self-managed GitLab instances.

## How it works

1. Open **GitLab issues** in the sidebar. You see the issues assigned to you; tabs switch to other views.
   - **In** picks where issues come from: this project, a group, or another project. Pick a group to see everyone's issues, not just yours.
   - **Assignee** and **Author**: anyone, you, unassigned, or a person.
   - **Labels**: click to include, **−** to exclude. Two labels of one scope, such as `priority::high` and `priority::critical`, mean either.
   - **Save view** keeps the filters as a tab. A tab can open by default.
2. Click an issue. It opens beside the list with its labels, milestone, description and comments.
3. Click **Send to agent…** and choose where the issue goes:
   - **New agent** starts a fresh agent. Pick the project, where it works (this workspace, a new worktree or the project folder), the model, the thinking level and the permission mode.
   - **Existing chat** sends the issue to a chat that is already open. A busy chat gets it after its current turn.
4. Edit the first message if you want, then send. The agent receives the issue with its comments and opens when it is ready.

The plugin picks the project for you when a local project has the issue's GitLab project as its Git remote. Otherwise it asks you to choose, so an issue never lands in the wrong repository.

## Board

Switch any issue list from **List** to **Board**. Each column is one value, and dragging a card changes that value in GitLab.

- **Columns** follow a scoped label such as `workflow::` by default. You can also group by state, assignee, milestone or another label scope.
  - The first column holds open issues without a label of that scope. Dropping a card there removes the label.
  - The last column holds closed issues. Dropping a card there closes the issue; dragging it out reopens it.
- **Lanes** add rows by assignee, milestone or another scope. Dropping into another lane changes that value too.
- **Undo** appears for a few seconds after each move.
- **Move…** on a card does the same without dragging, for touch screens and the keyboard.
- Cards show the priority from a `priority::` or `severity::` label, the milestone, the comment count and the assignees.
- A card shows the agent that **Send to agent…** started for the issue. Click it to open the chat.
- The board remembers its view, columns and lanes per project.

## Other places it shows up

- **Workspace panel.** Lists the issues of the workspace's GitLab project. Open it from the Explorer or with "GitLab: project issues" in the Command Center. Clicking an issue opens it in a tab beside the chat.
- **Composer attachments.** Choose "GitLab issue" in the composer's attachment menu. Search open issues assigned to you, or paste an issue URL or a reference such as `group/project#12`.
- **Attach to chat.** The button in the issue view adds the issue to the focused chat's composer without sending it.

## Setup

1. Install the GitLab CLI (`glab`) on the machine that runs the Paseo daemon.
2. Open the GitLab issues screen. If you are not logged in yet, it shows a login form.
3. Paste a personal access token with the `api` scope. The form links to the token page of your GitLab host.
   - A `read_api` token is enough for reading. Board moves and **Close issue** then fail with a message.

The plugin checks the token with GitLab and saves it with `glab auth login`, which uses the system keychain when one is available. The plugin itself stores no tokens. If `glab` is already logged in, skip steps 2 and 3. Paseo's built-in GitLab features use the same login.

In the plugin settings you can set:

- **GitLab host** for the GitLab issues screen and the attachment picker. Defaults to gitlab.com. Workspace panels always use the host of the repository's remote.
- **glab path** when the daemon cannot find `glab`. The plugin also checks common Homebrew and Linux locations.

Requires Paseo 0.19.0 or later. Tested on macOS.

## Data access

- The daemon runs `glab api` with your GitLab login. It runs `git` in workspace and project folders to read their remotes.
- Writes happen only when you move a card, use **Move…**, **Undo**, or **Close issue** / **Reopen**. They change labels, state, the assignee or the milestone of that one issue.
- Issue data stays in the app until you send or attach an issue. Then it goes to the agent's provider.
- What is sent: title, URL, state, labels, milestone, author, assignees and description, up to 20,000 characters. Issues sent through **Send to agent…** also include their comments.

## Limits

- Lists and boards show the 100 most recently updated issues that match the filters.
- A board lane by assignee uses the first assignee. Dropping a card into a lane makes that person the only assignee.
- Issues cannot change project from the board.
- The issue view shows the first 100 comments.
- A workspace has one issue tab. Picking another issue in the panel replaces it.
- The screen and the attachment picker use one GitLab host at a time.
- Repositories hosted on GitHub or Bitbucket are reported as not GitLab.
