# Tabs

Everything is a tab.

Tabs is an agent server, a local-exec daemon, an Electron desktop app and a native iOS app. It uses Claude by default and can also run on a ChatGPT sign-in (plugin `chatgpt`) or an OpenAI key. Spec: `docs/SPEC.md`.

Core is only the chat loop. Everything else is a plugin in `packages/server/src/plugins/<id>/`, wired in through manifest hooks. See `CLAUDE.md` and `docs/PLUGINS.md`.

## What it does

Plugin ids are in parentheses.

- Chat with Bots: streaming, replies and quotes, reactions, generative UI cards (`genui`), and documents, React and HTML canvases (`canvas`).
- Crews: groups of Bots with a shared brief, files and one thread (`crew`).
- Routines: recurring scheduled tasks (`routines`). Briefings: a morning digest and a pre-meeting card (`briefings`). Proactive nudges in the inbox (`proactive`).
- Library: text, PDF, Word, Excel and image files a Bot knows about (`files`).
- Memory with semantic search (`memory`, `retrieval`, `optmem`). Local embeddings use EmbeddingGemma 2 on a bundled llama-server; see `docs/local-fallbacks.md`.
- Meetings (`meetings`, with `transcription`): meeting recording and notes. Transcription uses OpenAI when an OpenAI key is set, otherwise local whisper.cpp (`base.en`, downloaded on first use). Dictation, talk mode, spoken replies and the wake phrase were archived: see `docs/archive/voice.md`.
- Coding: Claude Code sessions in your repos with approvals, a live terminal and a worker tree (`claude-code`).
- A Linux computer per Bot, on Docker or Apple containers, with a watchable screen (`computer`). Build the image with `pnpm box:build`.
- Browser: Bots browse in their own tabs inside the app (`boathouse-browser`); Chrome login import (`chromeimport`) shares sign-ins per Bot and site.
- Integrations: Google (Gmail, Calendar, Tasks, Drive, Docs, Sheets), iMessage, remote MCP servers by URL, and Mac local exec.
- Vault and secrets in the Keychain, backups, device pairing, and autonomy levels with an approval gate. Settings has a "Dev mode" switch for power-user options.

## Run

Needs Node 22 (`.nvmrc` is 22.23.5; the `better-sqlite3` native ABI must match) and pnpm 9 (`packageManager` is `pnpm@9.15.9`).

```sh
pnpm i
cp .env.example .env   # set ANTHROPIC_API_KEY; an OpenAI key is optional
pnpm dev               # server (:4000) + desktop (renderer :5173)
```

Data lives in `~/.boathouse/` (override with `BOATHOUSE_DATA_ROOT`). If `~/.grokbot-clone` already has data and `~/.boathouse` does not, that older folder is still used.

`pnpm package` builds the packaged Mac app (`scripts/package.mjs`). For a server-only host, run `pnpm --filter @boathouse/server start`.

## Layout

- `packages/protocol` - shared types and constants (consumed as TS source)
- `packages/server` - Hono API, agent loop, SQLite (`better-sqlite3`), plugins
- `packages/daemon` - runs shell/file actions on the Mac for the server
- `packages/desktop` - electron-vite app (main, preload, React renderer)
- `packages/siwc` - `@siwc/local`, the Sign in with ChatGPT OAuth and Responses client
- `ios/` - SwiftUI app and `BoathouseKit`; setup in `ios/SETUP.md`, installed with `ios/install.sh`
- `clients/browser-extension`, `clients/macos` - page/file capture extension and macOS Quick Actions; see `clients/README.md`

## Dev commands

| Command | What it does |
|---|---|
| `pnpm dev` | server and desktop together |
| `pnpm typecheck` | typecheck every package |
| `pnpm test:scoped` | tests for the current change only (see below) |
| `pnpm test`, `pnpm e2e`, `pnpm test:full` | full unit and Playwright suites |
| `pnpm box:build` | build the Bot computer image |
| `pnpm package` | build the packaged Mac app |
| `pnpm install-local` | package origin/build, smoke-test it on temp data, install to /Applications (`--no-install` stops after the smoke test) |
| `pnpm genui:bench` | generative UI gate benchmark |

CI (`.github/workflows/pr.yml`) runs `pnpm typecheck` and `pnpm test:scoped` on pull requests. The full suite runs nightly via `.github/workflows/full-e2e.yml` and before rebuilds, not per PR. Details are in `docs/testing.md`.

## QA for a change

- Write a scoped Playwright spec for the touched feature only at `packages/desktop/e2e/pr/<branch-slug>.spec.ts`, importing `test` and `expect` from `../fixtures`. Skip it if the change has no UI.
- `pnpm test:scoped` diffs against the merge base with `origin/build` (override with `SCOPED_BASE`) and runs only matching unit tests plus your spec. Flags: `--dry-run`, `--no-e2e`.
- The fixtures launch a throwaway Electron with `BOATHOUSE_E2E=1`, `BOATHOUSE_NO_FOCUS` (the window never takes focus), a fake provider, and its own `PORT` and `BOATHOUSE_DATA_ROOT`.
- Never use port 4000 or the owner's data dirs for tests. Give every throwaway run its own `PORT`, `BOATHOUSE_DATA_ROOT` and `--user-data-dir`. Kill only processes you started, by PID.

## Branches

Work branches (`feat/...`, `fix/...`, `docs/...`) open PRs into `build`. `build` is the integration branch the owner's dev app runs from. `main` mirrors `build` through periodic merge PRs from `build` into `main` (merge commits, not squash). Never push directly to `main`.

## Run the server on another machine (Tailscale)

Host (the machine that runs the agents):

1. Install Node 22, pnpm and Docker; clone this repo, run `pnpm i`, and create `.env` with `ANTHROPIC_API_KEY`.
2. Start the server under a process manager (launchd, systemd, pm2): `pnpm --filter @boathouse/server start`.
3. Expose it on your tailnet: `tailscale serve --bg 4000` (gives `https://<host>.<tailnet>.ts.net`).
4. Copy the owner token from `token` in the host's `~/.boathouse/server.json`.

Another computer that should run tools for this server (it needs Node 22 and a checkout with `pnpm install` done):

1. On the server: Settings > Serving > Let other computers use this server > Add a computer. It shows a one-time code and the command.
2. On the other computer, once: `./bin/boathouse-daemon install-cli` (links `boathouse-daemon` into `~/.local/bin`; no pnpm or Corepack involved at run time).
3. Then, from any folder: `boathouse-daemon join http://100.99.2.50:4000 12345678`. It pairs, starts the daemon if none is running (offering a launchd or systemd login service), waits until the daemon is connected and prints the reason if it is not (unreachable address, wrong or expired code, daemon not running, version mismatch).
4. `boathouse-daemon list | status | remove <server> | start | stop | restart | service install|uninstall` manage it afterwards. Joined servers live in `~/.boathouse/daemon-servers.json`; the daemon's live connection state is in `~/.boathouse/daemon-status.json`.

Use the server from the Tabs app on another computer: the same Add a computer dialog (or `pnpm pair --owner` on a headless server) also shows a `boathouse://join?…` link. Click it on that computer, or paste it in Settings > Serving > Pair a new server; Tabs pairs and offers to switch to that server. A computer that already joined with `boathouse-daemon join` reuses that pairing (the code stays unspent).

Client: Settings -> Server -> Remote, enter the URL and token, Test connection, Save, restart Tabs. The desktop then spawns no local server; its daemon connects to the remote one. Choose Local to go back. The event stream passes the token as a `?token=` query, so over a network use the `tailscale serve` HTTPS URL, not plain http.
