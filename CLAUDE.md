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

- The owner's dev app runs from the `build` worktree on `localhost:4000` with data in `~/.boathouse`, or `~/.grokbot-clone` when that folder already has data. Never use that port or those data dirs for tests. Give every throwaway server or Electron run its own `PORT`, `BOATHOUSE_DATA_ROOT` and `--user-data-dir`.
- Kill only processes you started (by PID). Never use pattern kills like `pkill -f`.
- QA per change: write a scoped spec at `packages/desktop/e2e/pr/<branch-slug>.spec.ts` for your changes and run `pnpm typecheck && pnpm test:scoped`. Do NOT run the full suite (`pnpm e2e`, `pnpm test`, `pnpm test:full`) per PR; it runs nightly and before rebuilds. See `docs/testing.md`.
