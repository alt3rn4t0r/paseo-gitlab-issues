# Demo daemon for listing screenshots

- Účel: screenshoty do `assets/` bez skutečných dat
- Data: vymyšlená issues `acme/storefront`, `acme/payments-api`
- Skutečná issues na listing nepatří
- `demo/glab` = falešné `glab`
  - umí `--version` a `api --hostname H ENDPOINT`
  - fixtures přímo ve skriptu
- Mimo npm balíček (`files` v `package.json`)

## Postup

1. Demo home `/tmp/paseo-demo/home/config.json`
   - `daemon.listen` = `127.0.0.1:6790`
   - `daemon.cors.allowedOrigins` = `["http://127.0.0.1:47392"]`
   - `daemon.relay.enabled` = `false`
   - `pluginsEnabled` = `true`
2. Nastavení pluginu před instalací
   - soubor `/tmp/paseo-demo/home/plugin-settings/gitlab-issues/gitlab.json`
   - `{"version":1,"values":{"host":"gitlab.com","glabPath":"<repo>/demo/glab"}}`
3. Demo repa s remote `git@gitlab.com:acme/<repo>.git`
   - `storefront`, `payments-api` v `/tmp/paseo-demo/repos/`
   - každé 1 commit
4. `paseo daemon start --home /tmp/paseo-demo/home`
5. `paseo plugin install --home /tmp/paseo-demo/home <repo> --id gitlab-issues`
6. `paseo project create --home /tmp/paseo-demo/home <cesta>` pro obě repa
7. Webové Paseo z aplikace
   - `cd /Applications/Paseo.app/Contents/Resources/app-dist`
   - `python3 -m http.server 47392 --bind 127.0.0.1`
8. Prohlížeč 1440×900 → Direct connection `127.0.0.1:6790`
   - Allow plugin
   - Settings → Appearance → Dark
9. Před screenshotem skrýt usage widget v sidebaru
   - element s `aria-label` začínajícím `Usage:`
   - ukazuje skutečné limity účtu
10. Úklid: `paseo daemon stop --home /tmp/paseo-demo/home`, zastavit server

## Screenshoty (7. 12. 2026)

- `assets/issue-details.png` — obrazovka, #142 vybrané
- `assets/issue-beside-chat.png` — workspace `main` ve `storefront`
  - vlevo prázdný New Agent, vpravo #142
  - workspace: `paseo workspace create --isolation local`
  - `+` → GitLab issues → #142, pak tab New Agent
- `assets/send-to-agent.png` — dialog „Send to agent…“ nad #142
- `assets/login.png` — z 3. 12. 2026, formulář beze změny
