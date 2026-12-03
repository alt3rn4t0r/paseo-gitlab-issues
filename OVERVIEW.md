# GitLab issues

Browse GitLab issues inside Paseo and send them to an agent chat. Works with gitlab.com and self-managed GitLab instances.

## Where it shows up

- **Workspace panel.** Lists issues of the workspace's GitLab project, found from the repository's Git remote. Open it from the Explorer or with "GitLab: project issues" in the Command Center.
- **GitLab issues screen.** A sidebar item that lists issues assigned to you or created by you across one GitLab instance.
- **Composer attachments.** "GitLab issue" appears in the composer's attachment menu. Search your open assigned issues, or paste an issue URL or a reference such as `group/project#12`.

Each issue can be expanded to read its description, opened in the browser, copied as a link, or sent to chat. "Send to chat" attaches the issue to the focused agent's composer. When no agent is focused, it uses the most recently active agent in the workspace, or on the host for the screen. The target is shown above the list.

## Setup

The plugin uses the GitLab CLI (`glab`) on the daemon machine. Install it there first.

To log in, open the GitLab issues screen or the plugin settings and paste a personal access token with the `read_api` scope. The form links to the token page of your GitLab host. The plugin checks the token with GitLab, then saves it with `glab auth login`, which keeps it in the system keychain when one is available. The plugin itself stores no tokens. An existing `glab` login works without this step, and the same login is used by Paseo's built-in GitLab features.

Open the plugin settings to set:

- **GitLab host** for the GitLab issues screen and the attachment picker. Defaults to gitlab.com. Workspace panels always use the host of the repository's remote.
- **glab path** when the daemon cannot find `glab` on its PATH. By default the plugin also checks common Homebrew and Linux locations.

Requires Paseo 0.18.2 or later. Tested on macOS.

## Data access

The daemon runs `glab api` with your GitLab login and `git remote get-url` in workspace directories. Issue data is shown in the app and is sent to the agent provider only when you send or attach an issue. The attached snapshot contains the issue title, URL, state, labels, author, assignees and description, up to 20,000 characters.

## Limits

- Lists show the 50 most recently updated issues that match the filters.
- The screen and attachment picker use one GitLab host at a time.
- Repositories hosted on GitHub or Bitbucket are reported as not GitLab.
