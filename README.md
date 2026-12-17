# GitLab issues for Paseo

A [Paseo](https://paseo.sh) plugin that shows your GitLab issues inside Paseo and hands them to an agent. Works with gitlab.com and self-managed GitLab.

![GitLab issues screen: saved view tabs and filters above the issue list, the selected issue with labels, description and comments on the right](assets/issue-details.png)

## What it does

- **Read issues without leaving Paseo.** The GitLab issues screen lists issues assigned to you, created by you, or everyone's in a group or project. Click one to read it beside the list: state, assignees, milestone, labels in their GitLab colors, the description and the comments.
- **Board with drag and drop.** Switch a list to Board. Columns come from a scoped label such as `workflow::`, the state, the assignee or the milestone. Dragging a card writes the change to GitLab, with Undo. Optional swimlanes by assignee or milestone.
- **Filters and saved views.** Filter by group or project, assignee, author and labels. Include or exclude a label; two labels of one scope (`priority::high`, `priority::critical`) mean either. Clicking a label on an issue filters by it too. Save the filters as a view tab and pick the one that opens by default.
- **Send an issue to an agent.** "Send to agent…" starts a new agent or sends the issue to a chat that is already open. The agent gets the issue with its comments.
- **Work on the right project.** The plugin matches the issue's GitLab project to your local projects by Git remote. When nothing matches, it asks instead of guessing.
- **Issues next to your code.** In a workspace, the GitLab issues panel lists the issues of that repository and opens each one in a tab beside the chat.
- **Attach an issue to any prompt.** "GitLab issue" appears in the composer's attachment menu.

![Board grouped by workflow:: labels: no workflow, ready, in progress, in review, and a collapsed Closed column](assets/board.png)

![Labels menu: high or critical priority included, labels grouped by scope, a minus button per label to exclude it](assets/label-filter.png)

![Workspace with an agent chat on the left and GitLab issue #142 open in a tab beside it](assets/issue-beside-chat.png)

![Send to agent dialog: project, location, model, thinking level, permission mode and the first message](assets/send-to-agent.png)

### Send to agent

| Choice | What happens |
| --- | --- |
| New agent | Pick the project, where the agent works (this workspace, a new worktree or the project folder), the model, the thinking level and the permission mode. Type to filter the model list. Edit the first message, then send. |
| Existing chat | Pick an open chat. A busy chat gets the issue after its current turn, so nothing is interrupted. |
| Attach to chat | Adds the issue to the focused chat's composer without sending it. |

## Requirements

- Paseo 0.19.0 or later with plugins enabled (Settings → Plugins → Enable plugins)
- [glab](https://gitlab.com/gitlab-org/cli) installed on the machine that runs the Paseo daemon

## Log in

If `glab` is already logged in to your GitLab host, there is nothing to do. Otherwise open the GitLab issues screen and paste a personal access token with the `api` scope (`read_api` is enough without the board's writes). The plugin checks it and saves it with `glab auth login`; the plugin itself stores no tokens.

![Login form with the GitLab host and a token field](assets/login.png)

For a self-managed instance, set **GitLab host** in the plugin settings. More about settings, data access and limits: [OVERVIEW.md](OVERVIEW.md).

## Install from source

```bash
git clone https://github.com/alt3rn4t0r/paseo-gitlab-issues.git
cd paseo-gitlab-issues
npm install
npm run typecheck
paseo plugin install "$PWD"
```

After editing: `npm run typecheck && npm test && paseo plugin reload gitlab-issues`.

Screenshots in `assets/` come from a demo daemon with made-up data, see [demo/README.md](demo/README.md).

## Layout

| Path | Runtime | Purpose |
| --- | --- | --- |
| `index.client.tsx`, `client/` | Paseo app | Screen, workspace panels, send dialog, settings, attachment source |
| `client/board.tsx` | Paseo app | Board view, drag and drop, Move menu |
| `client/filter-menus.tsx` | Paseo app | View tabs, In / Assignee / Author / Labels menus, Save view |
| `client/logic.ts` | Paseo app | Pure helpers (model search, filters and saved views, board columns and moves, relative time), importable from Node tests |
| `server/filter.ts` | Daemon | Filter → GitLab query: people, label requests, merge, excluded labels |
| `index.server.ts`, `server/` | Daemon | `glab api` reads and issue updates, Git remote parsing, project matching |
| `shared/gitlab.ts` | Both | RPC contracts, settings schema |
| `demo/` | — | Fake `glab` and steps for listing screenshots |
| `test/` | Node | Unit tests (`npm test`) |

## License

MIT
