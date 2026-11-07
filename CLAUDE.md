# Boathouse

## Architecture rule: anything that isn't the core chat is a plugin

Core is only the chat loop and its plumbing:

- the agent loop: turns, model calls, the tool execution pipeline, steering
- the transcript
- the approval gate and audit primitives
- the plugin and slot registry and its generic hooks
- auth, the HTTP and SSE shell, settings and storage primitives
- model provider clients
- generic desktop shells: chat view, side panel, rail, Settings shell, widget and artifact registries

Everything else is a plugin in `packages/server/src/plugins/<id>/`, wired in only through manifest hooks (routes, collections, context, tools, migrate, onAgentDelete, events, slots `provides`/`consumes`, and the rest in `plugins/types.ts`). That includes integrations, voice, routines, memory, files, crews, inbox and UI pages.

- Never add feature-specific code or names to core files such as `http.ts`, `db.ts`, `prompt.ts`, `loop.ts` or `snapshot.ts`.
- If a feature needs something core doesn't offer, add a **generic** hook that any plugin could use, then implement the feature behind it.
- The desktop renderer reaches feature UI through registries (nav items, rail tiles, settings pages, composer actions, widget renderers), not hard-coded imports.

## UI rules

- When the valid values are a known set (models, providers, Bots, crews, timezones, devices), use a select or searchable dropdown, never free text.
- The power-user switch is called "Dev mode" in all copy. The internal key is `devMode` (renamed from `advancedMode` / localStorage `boathouse.tweaker`; both old keys are still read as fallbacks).

## Working on this repo

- The owner's dev app runs from the main `app` checkout (`pnpm dev`; the old `.claude/worktrees/build` worktree no longer exists) on `localhost:4000` with data in `~/.boathouse`, or `~/.grokbot-clone` when that folder already has data. Never use that port or those data dirs for tests. Give every throwaway server or Electron run its own `PORT`, `BOATHOUSE_DATA_ROOT` and `--user-data-dir`.
- Kill only processes you started (by PID). Never use pattern kills like `pkill -f`.
- QA per change: write a scoped spec at `packages/desktop/e2e/pr/<branch-slug>.spec.ts` for your changes and run `pnpm typecheck && pnpm test:scoped`. Do NOT run the full suite (`pnpm e2e`, `pnpm test`, `pnpm test:full`) per PR; it runs nightly and before rebuilds. See `docs/testing.md`.

## Dev commands

- `pnpm install` (pnpm 9.15.9; CI uses Node 20). `better-sqlite3` is built for the Node that ran the install, so run server tests with that same Node; `ERR_DLOPEN_FAILED` means a mismatch.
- `pnpm dev`: server (`tsx watch`) and Electron app with hot reload. Use your own `PORT`, `BOATHOUSE_DATA_ROOT` and `--user-data-dir` (see above).
- `pnpm typecheck`: all packages. One package: `pnpm --filter @boathouse/server typecheck` (also `daemon`, `desktop`, `protocol`; `@siwc/local` has no tests).
- `pnpm --filter @boathouse/<pkg> test`: that package's unit tests (`node:test` through `tsx`). Server tests are slow.
- `pnpm test:scoped`: unit tests for files changed against `origin/build`, plus your `e2e/pr/` spec (`--no-e2e`, `--dry-run`). This is the per-PR check.
- `pnpm smoke`: build the desktop app and run the four smoke tests, before merging into `build`. `pnpm e2e` and `pnpm test:full` are the full suite: nightly or before a release, not per PR (`docs/testing.md`).
- `pnpm wt:prune`: list worktrees merged into build/main; dry run by default, `-- --delete` removes clean, idle ones (never forced).
- `pnpm package`: builds `Boathouse.app` with electron-builder. Owner-only; do not run it from a task. Signing and release plan: `docs/shipping.md`.
- iOS: `swift test --package-path ios/BoathouseKit`; `xcodebuild build -project ios/Boathouse.xcodeproj -scheme Boathouse -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO`. Device install: `ios/SETUP.md`.

## Conventions

- TypeScript, ESM (`"type": "module"`); server imports use `.js` suffixes.
- Tests are `node:test` files run with `tsx --test`, next to the code as `*.test.ts` (desktop: `src/test/*.test.ts` or beside `src/main`). Run only the files you touched while working.
- Comments are terse and say why, not what.
- Plugin first: new features go in a plugin behind manifest hooks, never in core files (rule above).
- Branch `feat/...`, `fix/...` or `docs/...` and open a PR into `build`; never push to `main`.
- Where things are: `ARCHITECTURE.md` (packages, processes, data flow, plugins, DB migrations); `docs/shipping.md` (signed builds and update channels).
