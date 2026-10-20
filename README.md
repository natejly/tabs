# Grok Bot clone

A pnpm/TypeScript clone of Grok Bot using Claude: an agent server, a local-exec daemon, and an Electron desktop app.
Spec: `docs/SPEC.md`.

## Run

```sh
pnpm i
cp ../.env .env   # or copy .env.example and set ANTHROPIC_API_KEY
pnpm dev          # server (:4000) + desktop (renderer :5173)
```

Other: `pnpm test`, `pnpm typecheck`.

## Packages

- `packages/protocol` - shared types and constants (consumed as TS source)
- `packages/server` - Hono API, agent loop, SQLite, routines, bridge
- `packages/daemon` - runs shell/file actions on this Mac for the server
- `packages/desktop` - electron-vite app (main, preload, React renderer)

Data lives in `~/.grokbot-clone/` (override with `GROKBOT_DATA_ROOT`).
