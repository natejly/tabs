# Boathouse

An agent server, a local-exec daemon, and an Electron desktop app. The model is Claude.
Spec: `docs/SPEC.md`.

## Run

```sh
pnpm i
cp ../.env .env   # or copy .env.example and set ANTHROPIC_API_KEY
pnpm dev          # server (:4000) + desktop (renderer :5173)
```

Other: `pnpm typecheck`, `pnpm test:scoped` (per PR), `pnpm test:full` (nightly and before rebuilds). See `docs/testing.md`.

## Packages

- `packages/protocol` - shared types and constants (consumed as TS source)
- `packages/server` - Hono API, agent loop, SQLite, routines, bridge
- `packages/daemon` - runs shell/file actions on this Mac for the server
- `packages/desktop` - electron-vite app (main, preload, React renderer)

Data lives in `~/.boathouse/` (override with `BOATHOUSE_DATA_ROOT`). If `~/.grokbot-clone` already has data and `~/.boathouse` does not, that older folder is still used.

## Run the server on another machine (Tailscale)

Host (the machine that runs the agents):

1. Install Node 20, pnpm and Docker; `git clone` this repo, `pnpm i`, and create `.env` with `ANTHROPIC_API_KEY`.
2. Start the server under a process manager (launchd, systemd, pm2): `pnpm --filter @boathouse/server start`.
3. Expose it on your tailnet: `tailscale serve --bg 4000` (gives `https://<host>.<tailnet>.ts.net`).
4. Copy the owner token from `token` in the host's `~/.boathouse/server.json`.

Client: Settings -> Server -> Remote, enter the URL and token, Test connection, Save, restart Boathouse. The desktop then spawns no local server; its daemon connects to the remote one. Choose Local to go back. The event stream passes the token as a `?token=` query, so over a network use the `tailscale serve` HTTPS URL, not plain http.
