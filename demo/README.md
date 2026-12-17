# Demo daemon for listing screenshots

- Purpose: screenshots in `assets/` without real data
- Data: made-up issues in `acme/storefront` and `acme/payments-api`
- Real issues do not belong in the listing
- `demo/glab` = a fake `glab`
  - supports `--version` and `api --hostname H ENDPOINT`
  - lists: `issues`, `projects/…/issues`, `groups/acme/issues`
  - filters: assignee, author, labels, `not[labels]`
  - `groups` and `projects` for the "In" menu
  - writes: `--method PUT --raw-field k=v` on an issue
  - fixtures live in the script
  - writes go to `/tmp/paseo-demo/glab-state.json`
    - delete it to reset the data
  - file `/tmp/paseo-demo/read-only` → writes fail like a `read_api` token
- Not part of the npm package (`files` in `package.json`)

## Steps

1. Demo home `/tmp/paseo-demo/home/config.json`
   - `daemon.listen` = `127.0.0.1:6790`
   - `daemon.cors.allowedOrigins` = `["http://127.0.0.1:47392"]`
   - `daemon.relay.enabled` = `false`
   - `pluginsEnabled` = `true`
2. Plugin settings before installing
   - file `/tmp/paseo-demo/home/plugin-settings/gitlab-issues/gitlab.json`
   - `{"version":1,"values":{"host":"gitlab.com","glabPath":"<repo>/demo/glab"}}`
3. Demo repositories with remote `git@gitlab.com:acme/<repo>.git`
   - `storefront`, `payments-api` in `/tmp/paseo-demo/repos/`
   - one commit each
4. `paseo daemon start --home /tmp/paseo-demo/home`
5. `paseo plugin install --home /tmp/paseo-demo/home <repo> --id gitlab-issues`
6. `paseo project create --home /tmp/paseo-demo/home <path>` for both repositories
7. Paseo web app from the desktop app
   - `cd /Applications/Paseo.app/Contents/Resources/app-dist`
   - `python3 -m http.server 47392 --bind 127.0.0.1`
8. Browser at 1440×900 → Direct connection `127.0.0.1:6790`
   - Allow plugin → Honza clicks it
     - auto mode blocks the agent from confirming plugin trust
   - Settings → Appearance → Dark
9. Before a screenshot, hide the usage widget in the sidebar
   - element whose `aria-label` starts with `Usage:`
   - it shows the real account limits
10. Pitfalls (2026-12-15)
   - daemon rewrites `config.json` → edit it as JSON, not with `sed`
   - browser remembers an old daemon → stuck on "Connecting"
     - fix: serve the app on a new port
     - add that origin to `allowedOrigins`, restart the daemon
   - `http.server` returns 404 on deep links → start at `/`
   - repos in `/tmp` may lose `.git` → `git init` + remote again
   - Paseo app update → browser keeps the old cached app
     - symptom: plugin icons missing, console "Lucide icons failed to load"
     - fix: open `/?v=<anything>` to bypass the cache
   - plugin settings file is deleted by `paseo plugin remove`
   - plugin installed from a deleted worktree → status `failed` (2026-12-17)
     - fix: `paseo plugin remove`, write settings again, install from this worktree
     - `glabPath` in settings points into the worktree too
   - plugin screens stay in the DOM when hidden (2026-12-17)
     - `browser_evaluate` clicks may hit the hidden copy
     - use `browser_snapshot` refs, or filter by `offsetParent`
   - agent's background `http.server` dies after 30 min
     - start it with the max timeout (2 h)
     - restart it once Honza is back
11. Cleanup: `paseo daemon stop --home /tmp/paseo-demo/home`, stop the server

## Screenshots

- `assets/issue-details.png` — 2026-12-17
  - the screen, saved view "Team bugs" active, #142 selected
  - view: In `acme/`, Assignee Anyone, label `bug`
- `assets/label-filter.png` — 2026-12-17
  - same view, Labels menu open
  - `priority::high` or `::critical` included, `docs` excluded
- `assets/issue-beside-chat.png` — 2026-12-07, detail panel unchanged
  - workspace `main` in `storefront`
  - empty New Agent on the left, #142 on the right
  - workspace: `paseo workspace create --isolation local`
  - `+` → GitLab issues → #142, then the New Agent tab
- `assets/send-to-agent.png` — 2026-12-15
  - "Send to agent…" dialog over #142
- `assets/login.png` — from 2026-12-03, the form is unchanged
- `assets/board.png` — 2026-12-17
  - board of `storefront`, sidebar collapsed, pane maximized
- `assets/promo/1-cover.png` — 2026-12-17
  - shot `board-all`: view "Team board", In acme/, Board
  - storefront workspace, pane maximized
- `assets/promo/2-*.png` … `5-*.png` — 2026-12-16, old toolbar
- `assets/promo/*.png`
  - Store card + listing images, 2000×1250
  - source: `demo/promo/index.html`, shots in `demo/promo/shots/`
  - shots: desktop 1440×900, phone 390×844
  - phone shot: app header cropped, shows the machine name
  - drag mid-state: mouse events via `browser_evaluate`, no `mouseup`
  - render: serve `demo/`, open `promo/index.html?s=<id>` at 2000×1250
  - screenshot is 2×, then `sips -Z 2000`
