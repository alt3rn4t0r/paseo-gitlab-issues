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

Switch between **Issues** and **Epics** in the screen or workspace panel. Both
views use the same scope labels (**Assigned to me**, **Created by me**, **All**),
state filters (**Open**, **Closed**, **All**), search and label presentation. The
initial scope matches Issues: **All** in a workspace, **Assigned to me** on the
standalone screen.

Personal scopes query the current user and accessible groups through
GitLab, then search Epic work items including descendants. They use the
configured GitLab host independently of the workspace remote. Results from all
groups are merged, deduplicated and sorted by update time. **All** uses the GitLab workspace's group, its descendants and all ancestor
groups; ancestors contribute their own epics without pulling in sibling groups.
Outside a GitLab workspace it uses a minimal cover of accessible groups, including
subgroups whose parents are not accessible. An optional group path can narrow **All** without being required
for normal browsing. Every scope supports state and keyword filters.

Epic requests batch group/scope queries into GraphQL aliases, with four
aliases per cold-start batch and four requests in flight. Batches adapt to the server's
complexity budget. Both CLI and JSON complexity errors transparently bisect
batches; only a single alias that still exceeds the budget produces a warning.
Username and group discovery are cached for ten minutes;
Refresh invalidates that discovery, while Epic results retain the existing
client freshness window. An inaccessible alias leaves a warning and preserves
other groups' results. Detail relations share bounded concurrency, and
authentication failures cancel queued and running requests.

Issue/Epic lists retain independent filters and scroll positions when switching.
Custom send prompts are remembered only after editing, separately by resource
type. Epic refresh failures keep the last successful detail visible with an error.
Both views share one header component: search first, then Scope, State and
Refresh in that order. On narrow panels each segmented control wraps as a whole
group. Optional group input and notices remain below the filters. Scope and
state retain their upstream labels. Issues still hides the All scope outside a
workspace.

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
**GitLab epic** composer attachment source opens with assigned epics. Typing a
keyword searches both assigned and authored epics across your groups, returning
at most 20 results. It also accepts an epic URL such as
`https://gitlab.example.com/groups/team/platform/-/epics/15` or `team/platform&15`.
Browsing results attach the work-item snapshot; an exact URL/reference or sending
from the detail view includes the full REST relationship summary.

### GitLab version and license requirements

Epics require **GitLab Premium or Ultimate**, on GitLab.com or self-managed GitLab.
The switch and view are hidden only with explicit **Community Edition (CE)**
evidence: `/metadata` returns `enterprise: false`, or a valid fallback `/version`
response has no `-ee` suffix. If metadata fails or the edition is unknown, Epics
stays visible. No group enumeration, permission denial, missing GraphQL field,
license error or empty result can hide the feature.

**EE always displays Epics**, including free GitLab.com groups. If an Epic API is
unavailable because of licensing or group access, its view displays a normal
Premium/Ultimate explanation without affecting Issues. Confirmed CE attachment
search returns no Epic results without an error. Issues keeps its upstream
behavior, including hiding the All scope outside a workspace.

Edition results are cached for ten minutes by host and configured glab path; the
client query uses the same identity. Refresh in either Issues or Epics forces the
same edition query to refresh. Metadata network/permission failures are unknown,
so they never hide Epics or block Issues. Group discovery is independent of edition
and reserves its bounded budget for member groups before other public/accessible
groups. Truncated discovery produces an explicit warning.

Assigned/created scopes require GraphQL Epic work-item filters. Older licensed
instances with REST Epic support keep the Epic view but explicitly report and
disable unavailable personal filters. Authentication errors remain visible and
are never replaced with data from another configured host.

Lists use GraphQL work items; details and exact-reference attachments use the
legacy REST Epics API. [GitLab deprecated the REST Epics API in 17.0](https://docs.gitlab.com/api/epics/)
and plans to remove it in API v5, recommending Work Items APIs for newer versions.
An instance can support GraphQL listing while REST details are unavailable. A
future migration of the detail API will be necessary when that REST API is removed.

Limitations:

- Scope **All** includes the workspace group, its descendants and every accessible
  ancestor group's own epics. Personal scopes and standalone **All** search a
  minimal cover of accessible groups and descendants, including subgroup-only access.
  Parent/child navigation can cross unrelated groups.
- Each Epic collection is capped at 1,000 entries, with an explicit warning if
  the limit is reached. The fallback parent scan uses the same bound across
  accessible ancestors; an inaccessible parent is reported.
- Unsupported child-epic, linked-issue or notes endpoints are labeled unavailable.
  Dates are nullable and use effective or inherited fields exposed by GitLab.
- Detail views and exact-reference attachments still use the REST Epics API.
  GraphQL listing can work on a newer instance even if REST details are unavailable.
- Group and Epic pagination are bounded, with warnings on incomplete results.
  Attachment search returns at most 20 results and only queries open epics.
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
The component regression tests use Node 22.15+ module hooks to transpile TSX and
React test renderer; production client modules remain bundled by Paseo.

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
