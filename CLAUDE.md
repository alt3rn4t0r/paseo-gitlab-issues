# paseo-gitlab-issues

- Paseo plugin: GitLab issues → agent
- User-facing description: `OVERVIEW.md` · development: `README.md`

## Development

- Main install `gitlab-issues` → the repository checkout on `main`
- Test a worktree as a second install `gitlab-issues-dev`
  - `paseo plugin install <worktree> --id gitlab-issues-dev`
  - copy settings from `~/.paseo/plugin-settings/gitlab-issues/`
  - without the copy, host = gitlab.com → 401
  - after merge: `paseo plugin remove gitlab-issues-dev`
- The plugin stores no token; it uses the `glab` login
- Checks: `npm run typecheck`, `npm test`
- Pure client logic → `client/logic.ts`
  - no React or Paseo imports
  - Node tests cannot load `.tsx`
- Screenshots in `assets/` only from the demo daemon → `demo/README.md`
- Before a release, click through every entry point in the demo daemon
  - typecheck does not catch what the host rejects at runtime
  - 2026-12-07: the broken issue panel was found only while taking screenshots
- Listing
  - Paseo Store = `OVERVIEW.md` + `media` in `paseo-plugin.json`
  - first image in `media` = the Store card
  - GitHub = `README.md` with screenshots
- Release → Paseo registry (as of 2026-12-15)
  - Git plugin: registry does not pick up new versions
  - npm plugins get automatic update PRs, Git ones do not
  - each release = new issue form in `getpaseo/plugins`
    - template `submit-plugin.yml`, title "Update GitLab issues to X.Y.Z"
    - source = `tree/vX.Y.Z` URL + pinned commit
    - images = raw URLs at that commit
    - CLI works: `gh issue create --label submission --body-file`
    - body = copy of the previous update issue
    - bot opens a review PR within ~5 min, maintainers merge it
  - 0.3.0 = issue #5903, PR #5904 (merged 2026-12-16)
  - 0.2.0 = #4800 · 0.1.0 = #4312
  - approval took ~4 h (0.3.0), ~1 h (0.2.0)
  - order: bump PR → merge → annotated tag `vX.Y.Z` → form
  - no GitHub releases, tags only
- Paseo 0.19 rejects custom panel `params` (as of 2026-12-07)
  - error "Panel … does not accept these params"
  - a `params` schema exists only from 0.20
  - workaround: handoff in `client/views.tsx`, last issue kept in `tab.state`
  - after raising the requirement to `>=0.20.0` → switch to `params`

## Decisions

- **Issue UX** — maintainer, 2026-12-07
  - Screen: list on the left, detail on the right
  - Workspace panel: issue opens as a tab beside the chat
  - Sidebar view rejected: it replaces the whole workspace list
  - ⌘I picker rejected: Command Center has no custom search
- **Sending to an agent** — maintainer, 2026-12-07
  - Model: the `github-board` plugin's dialog
  - New agent: project, location, model, thinking, mode
  - Existing chat: message is queued, the running turn is not interrupted
  - Project only from the Git remote, otherwise chosen by hand
  - Model search: word prefixes, not descriptions
- **No New workspace field** — maintainer, 2026-12-07
  - no "GitLab issue" field next to a new chat
  - issue into a prompt: composer attachment menu
- **Listing screenshots** — maintainer, 2026-12-07
  - demo data only, nothing from real projects
  - description: how it works, kept simple
- **Label filter and list controls** — maintainer, 2026-12-15
  - Approved from an HTML mockup before coding
  - `Labels ▾` menu with search, grouped by scope
  - one label per scope (GitLab scoped labels)
  - click a label in a row → filter by it
  - active filters: chips with ×, "Clear"
  - `Open | Closed | All` = one joined switch
  - scope = dropdown; project "All" → "All issues"
  - Refresh = icon with spinner
  - "My issues": labels collected from loaded issues
- **ADE research** (Conductor, VS Code GitLab Workflow, Superset), 2026-12-07
  - Common: list in the sidebar, "start work from issue"
  - A detail panel beside the chat exists nowhere else
