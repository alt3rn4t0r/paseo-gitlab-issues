# paseo-gitlab-issues

- Paseo plugin: GitLab issues → agent
- Popis pro uživatele: `OVERVIEW.md` · vývoj: `README.md`

## Vývoj

- Hlavní instalace `gitlab-issues` → `~/Developer/personal/paseo-gitlab-issues` (main)
- Worktree se testuje jako druhá instalace `gitlab-issues-dev`
  - `paseo plugin install <worktree> --id gitlab-issues-dev`
  - nastavení zkopírovat z `~/.paseo/plugin-settings/gitlab-issues/`
  - bez kopie host = gitlab.com → 401
  - po merge: `paseo plugin remove gitlab-issues-dev`
- Token plugin neukládá, bere login z `glab`
- Kontroly: `npm run typecheck`, `npm test`
- Čistá logika klienta → `client/logic.ts`
  - bez React a Paseo importů
  - Node testy `.tsx` nenačtou
- Screenshoty do `assets/` jen z demo daemonu → `demo/README.md`
- Před releasem proklikat každý vstup v demo daemonu
  - typecheck neodhalí, co host odmítne za běhu
  - 7. 12. 2026: rozbitý panel issue našly až screenshoty
- Listing
  - Paseo Store = `OVERVIEW.md` + `media` v `paseo-plugin.json`
  - první obrázek v `media` = karta ve Storu
  - GitHub = `README.md` se screenshoty
- Paseo 0.19 odmítá vlastní `params` panelu (as_of 7. 12. 2026)
  - chyba „Panel … does not accept these params“
  - `params` schéma až od 0.20
  - obchvat: předání v `client/views.tsx`, poslední issue v `tab.state`
  - po zvednutí na `>=0.20.0` → přejít na `params`

## Rozhodnutí

- **UX issues** — Honza 7. 12. 2026
  - Obrazovka: seznam vlevo, detail vpravo
  - Panel ve workspace: issue jako tab vedle chatu
  - Sidebar view zavrženo: nahradí celý seznam workspaces
  - ⌘I picker zavržen: Command Center neumí vlastní hledání
- **Odeslání agentovi** — Honza 7. 12. 2026
  - Vzor: dialog pluginu `github-board`
  - Nový agent: projekt, místo, model, thinking, režim
  - Existující chat: zpráva do fronty, nepřerušit běh
  - Projekt jen podle git remote, jinak ruční výběr
  - Hledání modelu: prefix slov, ne popisy
- **Bez pole na New workspace** — Honza 7. 12. 2026
  - nechce „GitLab issue“ vedle nového chatu
  - issue do promptu: menu příloh v composeru
- **Listing ze screenshotů** — Honza 7. 12. 2026
  - demo data, žádná firemní
  - popis: jak to funguje, jednoduše
- **Research ADE** (Conductor, VS Code GitLab Workflow, Superset) 7. 12. 2026
  - Běžné: seznam v sidebaru, „start work from issue“
  - Panel detailu vedle chatu jinde není
