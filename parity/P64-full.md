# P64 Command line: serve, thread, project, usage, doctor (full pass)

Branch feat/parity-p64 (no earlier PR; a stopped builder left only packages/protocol/src/clishim.ts and its test, which were kept and finished).

## Rows built
- desktop-shell-30: `tabs .` / `tabs app [dir]` approves the folder, opens an idle coding session and brings the app to it through a new `boathouse://code/<bot>/<session>` link (main/index.ts, main/remote.ts parseCodeLink). Starts the app first on macOS. Uses the HTTP API instead of T3's per-user socket (Electron has no need for one here).
- desktop-shell-32: launcher shim (protocol/clishim.ts), installed on first launch of a packaged app (main/cliCommand.ts, marker file so a later uninstall sticks), Settings > About > tabs command (Install, Reinstall, Add to PATH, Remove, shadow and PATH state). The bundle `tabs.mjs` is built by scripts/package.mjs into Resources/tabs and runs on the system Node (RunAsNode is disabled in the app).
- remote-devices-44: `tabs serve [--port --data-root --tailscale --pair]` (refuses a second server on the same data folder), `tabs app`.
- remote-devices-45: `tabs up` (background server, tailnet listener, pairing code) and `tabs status [--json]`; `tabs pair [--owner --label]`.
- remote-devices-46: `tabs thread start/send/show/list/configure/stop`, `tabs project list/add/rename/remove`, `tabs usage limits/tokens/cost`.
- remote-devices-47: `tabs doctor [--fix]`, `tabs trace summary`, `tabs triage`, `tabs feedback send/list` (local notes only), `tabs theme set/clear/show`, `tabs browser open`.
- remote-devices-51: `tabs install/uninstall`, `bin/tabs`, packaging/install.sh (curl, checksum), packaging/homebrew/tabs.rb, packaging/winget template; `pnpm package` also writes release/tabs-cli.mjs and its .sha256. Unverified, nothing published.
- automation-50: `tabs thread` with `--worktree`, `--title`, `--engine`, `--model`, `--effort`, `--mode`, `--option k=v`, `-` for stdin, `send --wait` (exit 1 failed or stopped, 2 waiting; a pending question is answered instead of queued), `--json`.
- automation-32 and settings-misc-42: `tabs doctor` plus the server's database space report and in-place VACUUM (`/api/tabscli/db`, `/api/tabscli/db/reclaim`), and Settings > About > Database space > Reclaim.
- providers-61 and settings-misc-39: `tabs usage` (new `/api/tabscli/usage` for daily totals by model; limits read the Claude plan status and the 7-day report; nothing asks a provider).

## Rows left out
- automation-12: reason 4, `tabs workflow ...` drives the workflow runtime of P82 (plugins/workflows), which has no merged PR (`gh pr list --state merged --head feat/parity-p82` prints nothing) and there is no `/api/workflows` to call.

Also not in the rows built, noted for the owner: a login service for the server itself (T3's `up` installs one) is remote-devices-48's package (run survival); `tabs up` starts a background server that stops at logout. T3's `--lan` and `--tailscale-serve` are not built: Tabs reaches other computers over the tailnet listener only (DECISIONS: pairing and approval gates).

## Settings added
Registry rows `about.cli` (tabs command) and `about.database` (Database space), both in About, scope mac, no stored value (they act on the machine). No new defaults.

## Server
New hidden plugin `tabscli` (`/api/tabscli/*`, whole prefix ownerOnly): info, db status and reclaim, trace summary, daily usage, environment theme (`environment-theme.json`, validated custom properties only), feedback notes. Four write routes classified in routeclass.test.ts. Applying the published theme in clients is P129 (Open VSX and environment themes).

## What QA should check later
- Packaged app: first launch installs ~/.local/bin/tabs; `tabs .` from a terminal opens the folder in the running and the not-running app; Settings > About row states (shadowed by /usr/bin/tabs on macOS, not on PATH, needs Node).
- `tabs serve --tailscale --pair` and `tabs up` on a Mac with Tailscale, then joining from a second computer.
- `tabs thread send --wait` against a real Claude Code or Codex question and approval; exit codes 1 and 2.
- `tabs doctor --fix` on a database with real free pages (Reclaim button too); it pauses the server for the duration of VACUUM.
- `tabs browser open` launches the Bot's browser if none is open (on a headless server this starts Chrome).
- install.sh, the cask and the winget template are unverified.
