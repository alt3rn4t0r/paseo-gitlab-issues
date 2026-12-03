# paseo-gitlab-issues

A [Paseo](https://paseo.sh) plugin that lists GitLab issues and sends them to an agent chat. See [OVERVIEW.md](OVERVIEW.md) for what it does.

## Requirements

- Paseo 0.18.2+ with plugins enabled (Settings → Plugins → Enable plugins)
- [glab](https://gitlab.com/gitlab-org/cli) logged in on the daemon machine: `glab auth login --hostname gitlab.com`

## Install from source

```bash
git clone https://github.com/alt3rn4t0r/paseo-gitlab-issues.git
cd paseo-gitlab-issues
npm install
npm run typecheck
paseo plugin install "$PWD"
```

After editing: `npm run typecheck && paseo plugin reload gitlab-issues`.

## Layout

| Path | Runtime | Purpose |
| --- | --- | --- |
| `index.client.tsx`, `client/` | Paseo app | Screen, workspace panel, settings, attachment source |
| `index.server.ts`, `server/` | Daemon | `glab api` calls, Git remote parsing |
| `shared/gitlab.ts` | Both | RPC contracts, settings schema |
| `test/` | Node | Unit tests for remote and URL parsing (`npm test`) |

## License

MIT
