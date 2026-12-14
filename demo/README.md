# Demo daemon for listing screenshots

- Purpose: screenshots in `assets/` without real data
- Data: made-up issues in `acme/storefront` and `acme/payments-api`
- Real issues do not belong in the listing
- `demo/glab` = a fake `glab`
  - supports `--version` and `api --hostname H ENDPOINT`
  - fixtures live in the script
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
   - Allow plugin
   - Settings → Appearance → Dark
9. Before a screenshot, hide the usage widget in the sidebar
   - element whose `aria-label` starts with `Usage:`
   - it shows the real account limits
10. Cleanup: `paseo daemon stop --home /tmp/paseo-demo/home`, stop the server

## Screenshots (2026-12-07)

- `assets/issue-details.png` — the screen, #142 selected
- `assets/issue-beside-chat.png` — workspace `main` in `storefront`
  - empty New Agent on the left, #142 on the right
  - workspace: `paseo workspace create --isolation local`
  - `+` → GitLab issues → #142, then the New Agent tab
- `assets/send-to-agent.png` — "Send to agent…" dialog over #142
- `assets/login.png` — from 2026-12-03, the form is unchanged

## Epic fixtures

The fake `glab` also serves `acme` and its subgroup `acme/commerce`.
Use the standalone **Epics** view with `acme/commerce` to verify ancestor rows,
then open `acme&15` for a parent, a child in a subgroup, linked issues in two
projects and discussion. `community` simulates a 403 for epics. No API requests
leave the demo process. Use a persistent directory for the demo home and fixture
repositories on machines where `/tmp` is memory-backed.

Verify open/closed filtering and search, parent/child navigation, linked issue
navigation, the send dialog, and the **GitLab epic** attachment picker. Check a
wide view and a compact view, including dark theme. Do not send a test message
to a real agent; inspect the dialog and attachment preview instead.


The GraphQL fixture reports the current user dynamically to the plugin and
supports Assigned to me, Created by me, All, state and keyword filters. Check
that workspace default scope is All and standalone default is Assigned to me.
Use optional group `community` with All to exercise capability fallback. Empty
and keyword attachment searches also run entirely against fixtures.
