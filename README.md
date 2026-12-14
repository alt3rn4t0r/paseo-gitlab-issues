# GitLab issues and epics for Paseo

A [Paseo](https://paseo.sh) plugin that shows your GitLab issues inside Paseo and hands them to an agent. Works with gitlab.com and self-managed GitLab.

![GitLab issues screen: the issue list on the left, the selected issue with labels, description and comments on the right](assets/issue-details.png)

## What it does

- **Read issues without leaving Paseo.** The GitLab issues screen lists issues assigned to you or created by you. Click one to read it beside the list: state, assignees, milestone, labels in their GitLab colors, the description and the comments.
- **Send an issue to an agent.** "Send to agent…" starts a new agent or sends the issue to a chat that is already open. The agent gets the issue with its comments.
- **Work on the right project.** The plugin matches the issue's GitLab project to your local projects by Git remote. When nothing matches, it asks instead of guessing.
- **Issues next to your code.** In a workspace, the GitLab issues panel lists the issues of that repository and opens each one in a tab beside the chat.
- **Attach an issue to any prompt.** "GitLab issue" appears in the composer's attachment menu.

![Workspace with an agent chat on the left and GitLab issue #142 open in a tab beside it](assets/issue-beside-chat.png)

![Send to agent dialog: project, location, model, thinking level, permission mode and the first message](assets/send-to-agent.png)

### Send to agent

| Choice | What happens |
| --- | --- |
| New agent | Pick the project, where the agent works (this workspace, a new worktree or the project folder), the model, the thinking level and the permission mode. Type to filter the model list. Edit the first message, then send. |
| Existing chat | Pick an open chat. A busy chat gets the issue after its current turn, so nothing is interrupted. |
| Attach to chat | Adds the issue to the focused chat's composer without sending it. |

## Epics

Switch between **Issues** and **Epics** in the screen or workspace panel. In a
workspace, the plugin reads the project's namespace from GitLab and lists epics
from its direct parent group and every accessible ancestor group. Each row shows
its source group. On the standalone screen, enter a group path such as
`team/platform` on the configured host. Both views support search and
open/closed/all filters.

Epic details include state, description, labels, effective start/due dates, the
parent epic, direct child epics, linked issues and non-system discussion notes.
Click a child or parent epic to open it, or a linked issue to use the existing
issue detail view, including issues in other projects.
Parent lookup follows GitLab's parent API link, including parents in unrelated
groups. If the link is missing or inaccessible (403/404), it falls back to an
ancestor-group scan.

**Send to agent…** and **Attach to chat** reuse the issue workflow. The epic
snapshot includes child epic and linked issue summaries (reference, title,
state and URL). The send dialog also includes discussion notes. Since epics can
span multiple projects, choose the project for a new agent explicitly. The
**GitLab epic** composer attachment source accepts an epic URL such as
`https://gitlab.example.com/groups/team/platform/-/epics/15` or `team/platform&15`.

Epic access requires a GitLab tier/version that exposes the REST Epics API and
permission to read the group. A 403/404 becomes an unavailable/incomplete-data
message; issue browsing continues to work. Personal namespaces do not have
epics. Authentication failures remain visible and do not change your glab login.

Limitations:

- Discovery includes the selected group and ancestors, not descendant/sibling
  groups. Child epic navigation can still cross groups when GitLab returns URLs.
- Each Epic collection is capped at 1,000 entries, with an explicit warning if
  the limit is reached. The fallback parent scan uses the same bound across
  accessible ancestors; an inaccessible parent is reported.
- Unsupported child-epic, linked-issue or notes endpoints are labeled unavailable.
  Dates are nullable and use effective or inherited fields exposed by GitLab.
- The integration uses the legacy REST Epics API. Instances that have removed it
  need a future Work Items API integration; they retain issue support.
- Epic descriptions use the same 20,000-character bound as issue descriptions.

## Requirements

- Paseo 0.19.0 or later with plugins enabled (Settings → Plugins → Enable plugins)
- [glab](https://gitlab.com/gitlab-org/cli) installed on the machine that runs the Paseo daemon

## Log in

If `glab` is already logged in to your GitLab host, there is nothing to do. Otherwise open the GitLab issues screen and paste a personal access token with the `read_api` scope. The plugin checks it and saves it with `glab auth login`; the plugin itself stores no tokens.

![Login form with the GitLab host and a token field](assets/login.png)

For a self-managed instance, set **GitLab host** in the plugin settings. More about settings, data access and limits: [OVERVIEW.md](OVERVIEW.md).

## Install from source

```bash
git clone https://github.com/alt3rn4t0r/paseo-gitlab-issues.git
cd paseo-gitlab-issues
npm ci --ignore-scripts
npm run typecheck
paseo plugin install "$PWD"
```

After editing: `npm run typecheck && npm test && paseo plugin reload gitlab-issues`.

Screenshots in `assets/` come from a demo daemon with made-up data, see [demo/README.md](demo/README.md).

## Layout

| Path | Runtime | Purpose |
| --- | --- | --- |
| `index.client.tsx`, `client/` | Paseo app | Screen, workspace panels, send dialog, settings, attachment source |
| `client/logic.ts` | Paseo app | Pure helpers (model search, relative time), importable from Node tests |
| `index.server.ts`, `server/` | Daemon | `glab api` calls, Git remote parsing, project matching |
| `shared/gitlab.ts` | Both | RPC contracts, settings schema |
| `demo/` | — | Fake `glab` and steps for listing screenshots |
| `test/` | Node | Unit tests (`npm test`) |

## License

MIT
