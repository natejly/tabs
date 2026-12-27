# Architecture

Tabs is an agent server with an Electron desktop app, an iOS app, a local-exec daemon and the `tabs` command as clients. Some stored and wire names still say `boathouse` (see [Names that still say boathouse](#names-that-still-say-boathouse)). Core is only the chat loop; everything else is a plugin (rule in `CLAUDE.md`).

## Packages

pnpm workspace (`pnpm-workspace.yaml`), TypeScript ESM throughout.

| Path | Package | What it is |
|---|---|---|
| `packages/protocol` | `@tabs/protocol` | Types and pure logic shared by every client: entries, settings and API types, slot ids, data-root resolution (`dataroot.ts`), Bot id, avatar, voice and `where` helpers. No runtime dependencies on the others. |
| `packages/server` | `@tabs/server` | The agent server (Hono on Node, SQLite). Agent loop, transcript, approvals, audit, plugin registry, HTTP + SSE API, model providers, all built-in plugins. |
| `packages/daemon` | `@tabs/daemon` | Local-exec daemon: runs shell, file, browser and iMessage requests from the server on a linked computer (macOS or Linux), behind a per-surface permission check and its own audit log. Also the `tabs` command (`src/tabs/`, `docs/cli.md`). |
| `packages/desktop` | `@tabs/desktop` | Electron app: main process, preload, React renderer (electron-vite), Swift helpers in `native/`, Playwright e2e in `e2e/`, packaging config. |
| `packages/cloud` | | Tabs Cloud: a Cloudflare Worker and D1 schema that keep sealed session and backup data on the owner's own account (`docs/cloud-sync.md`). |
| `packages/backup-watch` | | A Cloudflare Worker that checks, from outside a hosted server, that its off-site backups are fresh and complete (`packages/backup-watch/README.md`). Nothing in the app uses it yet. |
| `packages/siwc` | `@siwc/local` | ChatGPT sign-in (OAuth) and Responses client used by the `chatgpt` plugin. Typecheck only. |
| `ios/` | | SwiftUI app (`Tabs.xcodeproj`) and the `TabsKit` Swift package (pairing, deep links, talk/terminal logic) with its tests. |
| `clients/` | | Capture clients that post to `POST /capture`: a Chrome extension (deprecated, no longer used for browsing; see docs/internal-browser-only.md) and a macOS Quick Action installer. |
| `mobile-ref/` | | Currently one reference screenshot. Not built. |
| `scripts/` | | `package.mjs` (macOS and Linux; no Windows), `server-release.mjs` (the server alone, signed, for a Linux server; docs/shipping.md), `install-local.mjs`, `test-scoped.mjs`, `local-bins.mjs` (whisper/llama binaries), QA and perf scripts. |

## Processes at runtime

```
  renderer (React) --IPC--> Electron main --spawns--> server (Node, 127.0.0.1:4000) --spawns--> Bot computers
        |                        |                          ^   ^
        +---- HTTP + SSE --------|--------------------------+   +-- HTTP + SSE -- iOS app
                                 +--spawns--> daemon --- dials out (/uc/*) ---+
```

- **Electron main** (`packages/desktop/src/main/`): windows, tray, global shortcuts, permissions, updater, and supervision of the server and daemon. The renderer is sandboxed React and talks to the server directly over HTTP and SSE with the owner token; the preload exposes IPC only for what needs the OS (screenshots, permissions, files, windows).
- **Server**: `ensureServer()` (`src/main/server.ts`) checks `/health` first and spawns only if nothing answers. What answers must first prove that it is this data folder's own server (`/health?proof=<nonce>`, `@tabs/protocol/serverproof`, shared with the `tabs` command): until then `serverToken()` throws and nothing is sent to the port. The proof lasts as long as the main process's event stream; once that ends, `serverToken()` throws again and `window.ts` holds back the windows' requests until the next proof (a home server at that very address, through a tunnel, is let through). Only the stream uses `serverToken()`; every other call in main uses `checkedToken()`, which asks for the proof itself, so it works whenever the server is there. Anything else on the port is named in a box with Try again. The app always uses the address `127.0.0.1`, never `localhost`, which is `::1` too. Dev: `node --import tsx src/main.ts` in `packages/server`, output in `<dataRoot>/logs/server.log`. Packaged: the esbuild bundle `Resources/server/server.mjs` is run as an Electron `utilityProcess` (`forkPackaged` in `paths.ts`), so it dies with the app and needs no RunAsNode fuse; output goes to `logs/server.log`. It listens on `127.0.0.1` (port `PORT`, default 4000); extra bind addresses (for Tailscale) come from `bind.ts`. E2E never spawns one; Playwright starts its own. A remote server can be configured in Settings, and then nothing is spawned. One server per data folder: `main.ts` takes `<dataRoot>/server.lock` (`datalock.ts`, an open SQLite transaction the system drops when the process ends, however it ends) before it opens the database. A second one waits 5 s for the first to stop, then exits with code 75 and names it; the desktop app then waits for that server instead of counting a crash. Code in the server must never read `server.lock`: closing it would free the lock.
- **Start, hold and stop**: `main.ts` takes the lock, opens the database, runs `recover()` (`ctx.ts`) and then listens. `recover()` migrates core and plugins (`migrateAll`), then starts plugins, held turns and the scheduler. `ctx.boot` (`bootstate.ts`) says how far that got, which plugin migrations failed, and whether new work may begin (`quiet`). Two optional settings use it. While the file in `TABS_HOLD_FILE` exists, the server listens early, answers only `/health` and `/ready` (everything else is 503), and `recover()` waits after the migrations: no plugin start, turn, routine, job or model call until the file is gone. With `TABS_DRAIN_MS`, a stop (`drain.ts`) starts nothing new and waits that long for running turns; what arrives meanwhile is stored and runs after the next start (a routine stores 20 events, then refuses more, as a full queue does; an event whose run had begun waits for the owner, as after any restart, because that run may have done something). A plugin that asks for its own work again after a restart sends it with `resends`, and calls `loop.foldResults` in its `start`: what came in for that chat meanwhile (a worker's result, another Bot's reply, a coding session's note) is then read in that turn and does not start one of its own. Without these settings none of this happens: a stop does not wait, and a worker that a restart cut off tells its Bot so in a turn of its own. Code that starts work on its own must check `ctx.boot.quiet`.
- **Daemon**: same dev/packaged split (`daemon.ts`; dev is a detached child, packaged is a `utilityProcess`). The desktop mints a credential from the server and passes it over IPC; the daemon dials out (`/uc/hello`, `/uc/watch` SSE, `/uc/poll`, `/uc/submit`). The server never connects in.
- **Native helpers** (`packages/desktop/native/`, compiled to `resources/native/` by `scripts/build-*.mjs`, copied to `Resources/bin` when packaged): `sck` (system audio / screen capture), `ptt` (push to talk), and the `wake` and `stt` app bundles (wake phrase and Apple speech). Spawned by main-process modules (`sck.ts`, `ptt.ts`, `wake.ts`, `appleStt.ts`).
- **Bot computers ("boxes")**: per-Bot Linux containers with a display, driven by the `computer` plugin (`plugins/computer/`) through a `ComputerBackend` that is either Docker or Apple's `container` CLI. The image is built from `packages/server/docker/box-display` (`pnpm box:build`, or in-app).
- **Bot own computer** (`plugins/botcomputer`): a persistent home folder per Bot at `<dataRoot>/bots/<agentId>/home` on the always-on server, with its own clones, detached process groups (never killed by an app or session closing; only Stop or Wipe), a scrubbed env, a command policy plus a bubblewrap sandbox where it works, per-Bot autonomy (report / workspace / full), daily minute and disk limits, a queue of risky actions that waits on the owner with no timeout, and the activity log behind the "While you were away" digest. Its `hosts.ts` lists linked computers by the owner's names, defaulting to one marked always on; only the server's own computer can host today. A Bot's computer can live on a linked computer (a paired Tabs server): this server keeps the policy, limits and approvals and only the final run/stop/output/wipe cross to the host's `/api/botcomputer/host/*` routes (`botcomputer/remote.ts`), which refuse unless the host's owner turned hosting on.
- **iOS**: SwiftUI client of the same HTTP + SSE API. It pairs with a server over Tailscale (`TabsKit/Pairing.swift`) and uses a device token. It runs no agent code.

## Data and flow

- **Data root**: `resolveDataRoot()` in `packages/protocol/src/dataroot.ts`: `TABS_DATA_ROOT`, else its older names `BOATHOUSE_DATA_ROOT` and `GROKBOT_DATA_ROOT`, else `~/.boathouse`; an existing `~/.grokbot-clone` with a `server.db` is used until `~/.boathouse` has the migration marker. When that `server.db` is gone (damaged and moved aside, or missing), the folder that last held a database is used. Created `0700`. Holds `server.db`, `server.json` (owner token), `settings.json`, `audit.jsonl`, `logs/`, `backups/`, and `.env` (loaded last by `loadEnvFiles`).
- **Transcript**: `Transcript` (`transcript.ts`) is the only output channel. Each `Entry` has a per-Bot monotonic `seq` and a global `updatedSeq` that is bumped on every add or update; entries are rows in `entries` (`data` is the JSON). Every write is also published on the in-process `Hub` (`events.ts`).
- **Clients**: `GET /events?agentId=&since=` (SSE, `http.ts`) subscribes to the hub and first replays entries with `updatedSeq > since` (per-Bot replay capped at 1000), then streams `entry` and other channels, with a periodic heartbeat that also re-checks the token. Clients reconnect with their last `updatedSeq`. Everything else is `/api/*` JSON over HTTP with `Authorization: Bearer <token>`; `/events` also accepts `?token=` for EventSource. History pages come from `Transcript.page`.
- **Turns**: a prompt goes in through the API, `loop.ts` runs the turn against a provider (`providers/`), tools run through the pipeline with approvals and audit, and results land as entries. Server tools run in-process or in the Bot's box; tools that touch the owner's machine go through the `local-exec` slot to the daemon.
- **Storage**: SQLite (`better-sqlite3`, WAL) at `<dataRoot>/server.db`. Fixed tables plus JSON-document collections (`Coll`, `COLLS` in `db.ts` plus whatever plugins declare). When the file is damaged or missing, `openDb` moves it aside to `server.db.corrupt-<ts>` and puts the newest usable copy from `backups/` in its place (`lastRestore` tells plugins; the health plugin posts a card). With no usable copy it refuses on every start: a folder with a moved-aside file or a copy in it never opens as a new, empty app. `TABS_DB_CORRUPT=stop` ends the start instead and moves nothing; `TABS_REQUIRE_DATA=1` refuses a folder without a database.

## Plugins

- A plugin is `packages/server/src/plugins/<id>/index.ts` with a default-exported `PluginManifest` (`plugins/types.ts`). Core calls only manifest hooks: `tools`, `routes`, `collections`/`schema` (tables, collision-checked in `registry.ts` before the DB opens), `context` blocks, `migrate`, `start`, `booted`, `onAgentDelete`, `onAgentCreate`, `turnDone`, `turnEnd`, `inbox`, `library`, `trash` (items beside the files in a Bot's Trash, e.g. canvases), `index`, `connect`/`disconnect`, and others. Read `types.ts` for the list; it is the contract.
- **Registry**: `plugins/registry.ts` holds built-ins and runtime `mcp:<id>` and `pkg:<id>` plugins (`register`). **Built-ins** are listed in `BUILTIN` in `plugins/builtin.ts`; add a plugin there. Bots turn plugins on and off; `LEGACY_PLUGINS` is what pre-v3 Bots had.
- **`partOfCore`**: a manifest flag for plugins folded into Core (memory, web, routines, agents, docs, canvas, genui, files, code). They stay plugins but are always on: `idsFor` unions them in at read time (stored Bot lists are never rewritten) and `isOff` ignores `disabledPlugins` for them.
- **Coding-session MCP servers** (`plugins/code-mcp`, Settings > Tools): servers the owner approves reach Claude Code and Codex sessions through `runner.spawn` (`forSession`) as a 0600 `--mcp-config` file, never argv. Off unless `plugins['code-mcp'].share`; `${VAR}` references are filled at session start; OAuth sign-ins reuse `plugins/mcp/oauth.ts` (records with ids `cm-…` live in `code_mcp_servers`); per-thread switches live in `code_mcp_threads`.
- **Slots** (`slots.ts`, ids in `protocol`): swappable capabilities such as `sandbox`, `browser`, `memory`, `search`, `transcriber`, `notify`, `credential-store`, `retrieval`, `local-runtime`, `local-exec`. A plugin offers one with `provides` and depends on one with `consumes`; `SLOT_DEFAULTS` and `SLOT_DYNAMIC` in `builtin.ts` choose the default, and settings or a Bot override it.
- **Linking servers** (`plugins/devices/mesh.ts`, design in `docs/specs/pair-once-mesh.md`): `pnpm pair --link` on B mints an owner code with scope `mesh`; `pnpm mesh-link <B url> <code>` on A redeems it and hands B a token for A, so each holds a sealed token (`mesh_peers`) for the other. A link token reaches only `/api/mesh/*` (`principalScopes`). A paired client calls `POST /api/mesh/join` on its origin, which has each peer issue it a normal device row (`meshOrigin`, child of the link row); `GET /api/mesh` lists every server with addresses and computers. Revoking on any server tells the others (`meshIssued` / `meshOrigin`); unreachable peers wait in `mesh_outbox` and are retried each minute; unlinking revokes the link row, which cascades.
- **Desktop UI**: shell code never imports a plugin's UI directly. It gets plugin info and widget entries from the server snapshot and renders them through registries. Plugin modules live in `renderer/src/plugins/<id>/` (an `index.ts` per plugin, found by `import.meta.glob` in `plugins/registry.ts`, with a complete static fallback list for node tests); they contribute settings pages and views in `renderer/src/lib/nav.ts`, the command palette (`lib/palette.ts`), widget renderers in `plugins/<id>/widgets.tsx` (entry kind `widget`, selected by `pluginId`, loaded lazily by `widgets/registry.ts`) and entry rows in `plugins/<id>/rows.tsx`, and desktop-only contributions through `lib/pluginHost.ts` (screens, settings sections, More rows, IPC, shortcuts, windows; see `docs/PLUGINS.md`).

## Where Bot browsing runs

The Bot browser plugin (`plugins/boathouse-browser`) has two places a Bot's pages can open, chosen per Bot (Bot Details > "Where the browser runs") over a global default (the Tabs browser plugin setting "Where it runs"):

- **App** (`app`): tabs in a connected desktop app, reached over the owner-only relay socket (`relay.ts`). The owner watches and takes over in their own window. Cookies live in the app's `persist:bot-<id>` partition.
- **Cloud** (`cloud`): a Chromium on the server computer with the Bot's own profile at `<dataRoot>/boathouse-browser/profiles/<botId>`. It keeps going when no app is connected. It runs headless (`--headless=new`; a Linux server without `DISPLAY` or `WAYLAND_DISPLAY` always does), and any connected app watches it as a screencast (`view.ts`, `peek.ts`) and takes over by forwarding input, so no display or Xvfb is needed.
- **Automatic** (`auto`, the default): the app while one is connected, else cloud. `app` with no app connected refuses with a plain sentence rather than quietly browsing elsewhere.

Several apps can be connected at once (a Mac and a desktop PC). Each sends a stable computer id (a second WebSocket subprotocol, never a query string), its name and an `active` ping when the owner focuses or types in it. A Bot's browser session is pinned to one computer when it starts, so its tabs never split; a new session goes to the computer chosen in Settings > General > "Bot tabs open on", else the most recently used one. If a session's computer drops and does not return within the grace period the session ends rather than moving.

### Copied logins

Settings > General > Logins for Bots > "Copy logins from my Chrome" is the only way a login reaches a Bot's server-side browser, and it runs only on the owner's click. The Mac app (which holds the Chrome import; passwords are decrypted via Keychain there) sends the picked sites' cookies, and optionally saved passwords, to `POST /api/boathouse-browser/logins/copy` over the authenticated server connection (https required for a remote server). Nothing is copied in the background.

- Cookies: installed into the Bot's running browser, kept as sealed rows (`chromeimport_websealed`, AES-256-GCM, key wrapped by the server secret store: Keychain on a Mac, the data root's `secrets.key` file on Linux) and restored when the browser starts. Sensitive sites (`isSensitiveSite`) need a typed confirmation and last at most one day.
- Passwords: sealed in `boathouse_browser_vault` and read only by `autofill.ts`, which fills empty sign-in fields in an isolated world and never submits. The model gets no password: tool results are scrubbed (`scrubPasswords`), page snapshots mask password fields, and audit entries list sites only.
- localStorage is not copied. Revoke is per Bot and site ("Sign the Bot out") or everywhere; each copy and sign-out is audited by site name.
- The Linux server key protects database copies and backups, not an attacker holding the server account; the profile's cookie store relies on 0700 file permissions.


## Newer plugins worth knowing

- `claude-code`, `codex-cli`, `cursor-cli`, `grok-cli` and `acp-engine`: coding sessions and the engines behind them; `coding` holds what they share.
- `cloudsync`: session sync and backups through `packages/cloud`, sealed with a key from the owner's passphrase before upload.
- `workflows`: durable TypeScript workflows from the workflows folder, behind a Labs switch, with schedule, webhook, issue and pull-request triggers that are each off until turned on.
- `tabscli`: the routes the `tabs` command needs. Tabs also serves MCP (`/mcp`) so other apps can use it.

## Database migrations and backups

Core schema changes are versioned migrations in `packages/server/src/db.ts` (`MIGRATIONS`, append-only; version is `PRAGMA user_version`, with v1 as the baseline). `openDb` runs pending ones, each in a transaction with its version bump, and before the first one on an existing database it writes a `VACUUM INTO` snapshot to `<dataRoot>/backups/server-pre-v<N>-<timestamp>.db`. A database newer than the app is refused. Without a schema step, the first start of a packaged build that this database has not seen writes `server-pre-build-<old>-to-<new>-<timestamp>.db` instead, because plugin `migrate` hooks change data too. The names are version and commit (`buildInfo`), and the builds that have run are kept in the database (`builds` in `settings`), so going back to a build and forward again makes no second copy. It is checked before it counts, and the newest 3 are kept. When it cannot be made (it has to leave 2 GB free), the server logs why and starts without it. With `TABS_DB_CORRUPT=stop` damage found in this copy, or in the one before a schema step, ends the start before anything is changed. A run from source has no commit and makes none. `startDbBackups` (started from `main.ts`) writes a daily `server-auto-*.db` and keeps the newest 7 automatic and 3 pre-migration files. A daily copy is checked first (`PRAGMA integrity_check`, as in a restore, in `dbcheck.ts`, on a worker thread); one that fails is kept as `.bad` (the last one only), no older copy is deleted, and `lastBackupProblem` tells plugins until a later copy passes (the health plugin reports it). Plugin `migrate(ctx)` hooks are separate: they are idempotent data fixes that run on every boot from `recover()`.

`src/check.ts` (`node check.mjs <folder>`; the work is in `datacheck.ts`) tells whether a version runs on existing data: it migrates the folder, checks the database, opens the stored secrets and prints row counts, failed migrations and changed files as one JSON object, and ends with 0 or 1. It starts nothing. It changes the folder, so give it a copy.

## Where to read more

- `CLAUDE.md`: the plugin rule, UI rules, workflow, dev commands.
- `docs/SPEC.md`: original build spec (older than the plugin architecture; the code wins).
- `docs/PLUGINS.md`: desktop plugin host and the plugin/MCP/skills design.
- `docs/testing.md`: scoped QA, smoke, nightly full suite, CI.
- `docs/shipping.md`: signing, notarization and update channels.
- `docs/HARDENING.md`, `docs/autonomy-audit.md`: security and approval model.
- `docs/ui-rules.md`, `docs/skills/`: UI rules; skills shipped with the app.
- `docs/guide/`: the user guide. `TABS.md` there is what `/guide` and the `boathouse-guide` skill show.
- `docs/ios-parity.md`, `ios/SETUP.md`: iOS status and device setup.
- `docs/cloud-sync.md`: Tabs Cloud. `docs/cli.md`: the `tabs` command.
- `docs/local-fallbacks.md`: bundled whisper and llama.cpp fallbacks.
- `docs/screen-agent.md`: the screen agent for Bot computers (the `screenagent` plugin, off by default).

## Names that still say boathouse

The app was called Boathouse. Text, packages (`@tabs/*`), symbols, folders and env vars (`TABS_*`) use the new name. These keep the old one, because installed copies, saved data or the OS look them up by it. Do not rename one without a migration:

- **On disk:** `~/.boathouse`, the Electron data folder `Boathouse`, `~/.boathouse-capture`, `~/boathouse-scratch`, git refs under `refs/boathouse/`, Docker names `boathouse-box-*`.
- **Stored keys and ids:** `boathouse.*` and `boathouse:*` browser storage, the `persist:boathouse-web` partitions, the plugin id (so the folder and routes) `boathouse-browser`, the tool `boathouse_browser`, the MCP server name `boathouse` (`mcp__boathouse__*` appears in saved approvals), the skills `boathouse-guide` and `how-boathouse-works`, the `boathouse` dashboard style.
- **Between versions:** the `boathouse://` scheme, the `X-Boathouse-Client` header, the `Boathouse.*` relay methods, `boathouse-daemon-*` messages, `boathouse-plugin.json` and `boathouse-catalog.json`.
- **Known to the OS:** bundle ids `com.natejly.boathouse*`, service labels `com.boathouse.*`, the "Boathouse Computer Use" helper and the `boathouse-*` native helpers (macOS permissions are granted to them).
- **Old names still accepted:** `BOATHOUSE_*` env vars (`packages/protocol/src/envcompat.ts`), the `boathouse-daemon` command, "Hey Boathouse", and card titles saved before the rename.
