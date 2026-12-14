# GitLab issues

Read your GitLab issues inside Paseo and hand them to an agent in two clicks. Works with gitlab.com and self-managed GitLab instances.

## How it works

1. Open **GitLab issues** in the sidebar. You see the issues assigned to you or created by you.
2. Click an issue. It opens beside the list with its labels, milestone, description and comments.
3. Click **Send to agent…** and choose where the issue goes:
   - **New agent** starts a fresh agent. Pick the project, where it works (this workspace, a new worktree or the project folder), the model, the thinking level and the permission mode.
   - **Existing chat** sends the issue to a chat that is already open. A busy chat gets it after its current turn.
4. Edit the first message if you want, then send. The agent receives the issue with its comments and opens when it is ready.

The plugin picks the project for you when a local project has the issue's GitLab project as its Git remote. Otherwise it asks you to choose, so an issue never lands in the wrong repository.

## Other places it shows up

- **Workspace panel.** Lists the issues of the workspace's GitLab project. Open it from the Explorer or with "GitLab: project issues" in the Command Center. Clicking an issue opens it in a tab beside the chat.
- **Composer attachments.** Choose "GitLab issue" in the composer's attachment menu. Search open issues assigned to you, or paste an issue URL or a reference such as `group/project#12`.
- **Attach to chat.** The button in the issue view adds the issue to the focused chat's composer without sending it.

## Setup

1. Install the GitLab CLI (`glab`) on the machine that runs the Paseo daemon.
2. Open the GitLab issues screen. If you are not logged in yet, it shows a login form.
3. Paste a personal access token with the `read_api` scope. The form links to the token page of your GitLab host.

The plugin checks the token with GitLab and saves it with `glab auth login`, which uses the system keychain when one is available. The plugin itself stores no tokens. If `glab` is already logged in, skip steps 2 and 3. Paseo's built-in GitLab features use the same login.

In the plugin settings you can set:

- **GitLab host** for the GitLab issues screen and the attachment picker. Defaults to gitlab.com. Workspace panels always use the host of the repository's remote.
- **glab path** when the daemon cannot find `glab`. The plugin also checks common Homebrew and Linux locations.

Requires Paseo 0.19.0 or later. Tested on macOS.

## Data access

- The daemon runs `glab api` with your GitLab login. It runs `git` in workspace and project folders to read their remotes.
- Issue data stays in the app until you send or attach an issue. Then it goes to the agent's provider.
- What is sent: title, URL, state, labels, milestone, author, assignees and description, up to 20,000 characters. Issues sent through **Send to agent…** also include their comments.

## Limits

- Lists show the 50 most recently updated issues that match the filters.
- The issue view shows the first 100 comments.
- A workspace has one issue tab. Picking another issue in the panel replaces it.
- The screen and the attachment picker use one GitLab host at a time.
- Repositories hosted on GitHub or Bitbucket are reported as not GitLab.

## Epics

The Epics view uses the same scope labels, state filters and initial scope as
Issues: All in a workspace, Assigned to me on the standalone screen. Personal
scopes search your accessible groups and descendants on the configured host.
All includes the workspace's GitLab group, descendants and ancestor groups'
own epics. Outside a GitLab workspace it covers accessible groups, including
subgroups whose parents are inaccessible. An optional group path can narrow All.
Results show their source group and are merged by update time without duplicates.

Read dates, labels, parent/child epics, linked issues and discussion. Parent links
can cross unrelated groups. Linked issues open in the existing issue view.
The GitLab epic attachment picker lists assigned epics by default; keywords search
assigned and authored epics, capped at 20 results. Exact URLs and `group&123`
references also work. Browse results attach a work-item snapshot; exact references
and the detail send workflow include REST relationship summaries. The send dialog
also includes discussion notes. Choose a project explicitly for a new agent.

Epics requires GitLab Premium or Ultimate. Only confirmed Community Edition (CE)
evidence from instance metadata/version hides the Epic switch and view. EE,
including free groups, always keeps Epics visible and displays a licensing/access
explanation when its APIs are unavailable. Unknown edition and metadata failures
also keep the feature visible without blocking Issues. Edition probes are cached
by host and glab path for ten minutes; both views' Refresh buttons retest them.
Issues retains its upstream behavior. Member groups are discovered before public
groups, and truncation is reported independently of edition detection.

Personal filters require GraphQL Epic work-item support. If unavailable, the UI
names and disables the unsupported filters and falls back to REST All with an
explicit notice. Unsupported REST endpoints also report unavailability. Details
still require REST Epic access. Pagination is bounded with incomplete-data
warnings, and descriptions are capped at 20,000 characters. This uses the existing
glab login; tokens are not stored by the plugin.

The REST Epics API was deprecated in GitLab 17.0 and is scheduled for removal in
API v5. Lists use GraphQL work items; details currently require the legacy REST
API, so a future detail migration is needed when it is removed.
