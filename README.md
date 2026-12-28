# Tabs

Everything is a tab.

Tabs is a personal agent app that runs on your own computer. You chat with Bots that can read the web, use your apps, write documents, run code and work while you are away. It asks before it does anything sensitive. It is also a browser and a place to run coding agents (Claude Code, Codex, Cursor, Grok), so chats, web pages, files and coding sessions sit side by side as tabs. Your chats, files and keys stay on your computer; only what you send to a model provider you picked leaves it.

It uses Claude by default and can also run on a ChatGPT plan, a Cursor plan, an API key or a model on your own computer.

## What it can do

- **Chat** with Bots: streaming, replies and reactions, cards you can act on, small apps and HTML pages drawn in the chat, canvases and documents, crews of several Bots in one chat.
- **Stay in control**: approval cards, three permission levels, plan first, and Stop all.
- **Connections**: Gmail, Calendar, Tasks, Drive, Docs and Sheets, Messages (Mac), MCP servers such as Notion, Linear, Sentry, Slack, and skills.
- **Browser**: Chrome-like tabs, bookmarks, history, downloads; a Bot can browse in its own tab while you watch; import from Chrome and other browsers.
- **Coding sessions** in your repos with approvals, worktrees, terminals, diffs and pull requests.
- **A computer per Bot** (a Linux container on Docker or Apple containers) with a screen you can watch.
- **Automations**: routines, watches, check-ins and workflows.
- **Library** of what Bots made and what you uploaded, with optional backup to your Google Drive.
- **Several computers and your iPhone**: link computers, sync coding sessions and encrypted backups through your own Cloudflare account, chat from the phone.

The [user guide](docs/guide/README.md) has one short page for each.

## Install

There is no download yet: you build it from this repository. You need [Node 22](.nvmrc) and pnpm 9.

```sh
git clone https://github.com/natejly/tabs
cd tabs
pnpm i
```

### Linux

`pnpm i` compiles a native terminal library, so you also need `python3`, `make` and a C++ compiler.

```sh
pnpm install-local
```

It builds `origin/build`, checks the result on throwaway data, copies it to `~/.local/opt/Tabs` and adds a launcher entry. On Ubuntu 23.10 or newer it prints two `sudo` commands that let the browser sandbox run; run them once. There is no `deb` or AppImage and no auto-update.

### macOS (Apple silicon)

```sh
pnpm install-local
```

This installs `/Applications/Tabs.app`. The build is signed only if you have your own signing identity, so it may need to be allowed in System Settings the first time.

### Windows

There is no Windows build. Running from source (`pnpm dev`) has not been tried on Windows.

### Run from source without installing

```sh
pnpm dev               # server (port 4000) and the desktop app
```

Do not run it while an installed Tabs is running: they use the same port and data. If you do, the second server stops before it touches the data and says which one has it.

## First-time setup

1. Open Tabs. The setup page asks you to set up one agent: sign in to a Claude or ChatGPT plan, or install a coding agent from there. You can also start without one.
2. The rest is optional: look, browser import, apps, phone, sync and your first Bot. Run it again any time with **Run setup again** in **Settings > General > Get started**.
3. To give Bots computers of their own, install Docker (or Apple containers on a Mac) and turn computers on for a Bot.
   Nothing starts until you say so.

Local models, and hosted ones that take an API key (OpenRouter, Gemini, DeepSeek, Groq, Together or any OpenAI-compatible address), are connected in **Settings > Models > Local models**.

## Where your data lives

| What | Where |
| --- | --- |
| Chats, memory, files, settings, vault, logs | `~/.boathouse/` (set `TABS_DATA_ROOT` to move it), or the folder of a restored backup you chose to use, named in **Settings > Backup & storage > Backups** |
| Browser cookies, logins and window state | the app data folder named `Boathouse` (`~/.config/Boathouse` on Linux, `~/Library/Application Support/Boathouse` on macOS) |
| Encrypted backups (when you turn them on) | a folder you can see in **Settings > Backup & storage > Backups** |

The folder names keep the project's old name on purpose, so existing data is not lost. Keep `secrets.key` in the data folder with any copy you make; without it the stored secrets cannot be read.

## Update

For a build you installed with `install-local`: `git pull`, `pnpm i`, then `pnpm install-local` again. The previous copy is kept. **Settings > About** also has Check for updates for copies built with an update feed token; see [docs/updating.md](docs/updating.md), which also covers the coding CLIs.

## More

- [User guide](docs/guide/README.md)
- [The `tabs` command](docs/cli.md)
- [Cloud sync and backup](docs/cloud-sync.md)
- [iPhone setup](ios/SETUP.md)
- [Architecture](ARCHITECTURE.md), [plugins](docs/PLUGINS.md), [testing](docs/testing.md), [UI rules](docs/ui-rules.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## For developers

Core is only the chat loop. Everything else is a plugin in `packages/server/src/plugins/<id>/`, wired in through manifest hooks. See `CLAUDE.md` and `docs/PLUGINS.md`.

### Layout

- `packages/protocol` - shared types and constants (consumed as TS source)
- `packages/server` - Hono API, agent loop, SQLite (`better-sqlite3`), plugins
- `packages/daemon` - runs shell and file actions on a computer for the server, and the `tabs` command
- `packages/desktop` - electron-vite app (main, preload, React renderer)
- `packages/cloud` - the Cloudflare Worker behind cloud sync
- `packages/backup-watch` - a Cloudflare Worker that checks a hosted server's off-site backups from outside
- `packages/siwc` - `@siwc/local`, the Sign in with ChatGPT OAuth and Responses client
- `ios/` - SwiftUI app and `TabsKit`; installed with `ios/install.sh`
- `clients/browser-extension`, `clients/macos` - capture extension and macOS Quick Actions; see `clients/README.md`

### Commands

| Command | What it does |
|---|---|
| `pnpm dev` | server and desktop together |
| `pnpm typecheck` | typecheck every package |
| `pnpm test:scoped` | tests for the current change only |
| `pnpm test`, `pnpm e2e`, `pnpm test:full` | full unit and Playwright suites |
| `pnpm box:build` | build the Bot computer image |
| `pnpm package` | build the app for macOS or Linux |
| `pnpm install-local` | package `origin/build`, smoke-test it on temp data, install it (`--no-install` stops after the smoke test, `--ref <rev>` builds another commit) |
| `pnpm genui:bench` | generative UI gate benchmark |

CI (`.github/workflows/pr.yml`) runs `pnpm typecheck` and `pnpm test:scoped` on pull requests. The full suite runs nightly and before rebuilds. Details are in [docs/testing.md](docs/testing.md).

### QA for a change

- Write a Playwright spec for the touched feature only at `packages/desktop/e2e/pr/<branch-slug>.spec.ts`, importing `test` and `expect` from `../fixtures`. Skip it if the change has no UI.
- `pnpm test:scoped` diffs against the merge base with `origin/build` (override with `SCOPED_BASE`) and runs only matching unit tests plus your spec. Flags: `--dry-run`, `--no-e2e`.
- The fixtures launch a throwaway Electron with `TABS_E2E=1`, `TABS_NO_FOCUS`, a fake provider, and its own `PORT` and `TABS_DATA_ROOT`.
- Never use port 4000 or the owner's data dirs for tests. Give every throwaway run its own `PORT`, `TABS_DATA_ROOT` and `--user-data-dir`. Kill only processes you started, by PID.

### Branches

Work branches (`feat/...`, `fix/...`, `docs/...`) open pull requests into `build`, the integration branch. `main` mirrors `build` through periodic merge pull requests (merge commits, not squash). Never push directly to `main`.

## A server on another computer (Tailscale)

Host (the computer that runs the agents):

1. Install Node 22, pnpm and Docker; clone this repo, run `pnpm i`, and create `.env` with `ANTHROPIC_API_KEY`.
2. Start the server under a process manager (launchd, systemd, pm2): `pnpm --filter @tabs/server start`, or use `tabs serve`.
3. Expose it on your tailnet: `tailscale serve --bg 4000` (gives `https://<host>.<tailnet>.ts.net`).
4. Copy the owner token from `token` in the host's `~/.boathouse/server.json`.

Use it from the app on another computer with **Settings > Serving > Pair another computer** (a pairing code or join link; `tabs pair --owner` prints one). To lend another computer to this server, see [linked computers](docs/guide/linked-computers.md). Use the HTTPS Tailscale URL, not plain http, over a network.
