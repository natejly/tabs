# QA 2026-10-25: Claude Code connector, live TUI, worker cards, Codex setup

Headless shard, run on branch `qa-cc-connector-1025`, which was cut from `origin/build` at fae80e37. This run did no packaging, no full app build and no device install. Node 22.

## Results

| Feature | Check | Result |
|---|---|---|
| Claude Code connector (runner, hooks, policy, perms, merge, git, store, tools, CLI resolution) | `plugins/claude-code/*.test.ts` unit tests | Pass (all area unit tests pass, one skipped) |
| Claude Code connector, live run with the real `claude` CLI | Throwaway script drives `startSession` through the real node-pty plus the hooks handshake | Pass: Starting → running → idle, reply "PONG", and the Bot is told "finished its turn" |
| Folder-trust dialog | The same live script in an untrusted temp repo | Pass: it surfaces as waiting with "Needs you: trust this folder in the terminal". Raw terminal input accepts it once the TUI is listening. Keys sent within about 1s of the dialog are dropped (known; see the cc-connector QA from PR #192) |
| Live TUI terminal (node-pty, ws attach, input/resize routes) | `term.test`, `termroutes.test`, node-pty native load, e2e `live-tui-attach`, `wt-codeterm` | Pass. `wt-codeterm` failed when run in a batch, fixed in #218 |
| Live CLI default / coding session cards | e2e `live-cli-default`, `coding-live-cli`, `wt-codingplugin`, `wt-dragcode` | Pass |
| Agent-started session takes owner text | e2e `wt-termfix` | Failed on every run because the spec was stale (Summary is no longer the default view). Fixed in #218 |
| Worker cards (Details pane card, click opens Coding tab) | e2e `worker-cards`, desktop `workers.test`, `botCoding.test`, `codeDock.test` | Pass. The spec was leaking its fetch stub into later tests, fixed in #218 |
| Codex setup: binary resolution, sign-in status | `codex/run.test.ts`; `/api/codex/status` on a throwaway server | Pass: `{"installed":true,"loggedIn":true,"method":"ChatGPT"}`, found through the ChatGPT.app fallback (no `codex` on PATH) |
| Codex headless run | `codexArgs` plus `resolveCodexBin`, run for real in read-only sandbox | Pass: the agent replied "PONG" |
| Codex setup UI | New e2e `qa-cc-connector-1025` (Apps, then the Codex card shows the status line) | Pass |
| Typecheck | `pnpm typecheck` (desktop + server) | Pass |

E2E summary after the fixes: 17 of 17 area specs pass in one large-dark batch, and the changed specs also pass on small-light.

## Bugs found

None in the product. The three test bugs:

1. `e2e/pr/wt-termfix.spec.ts` was stale. Terminal became the default session view, and the "Message this session" box only exists in Summary.
2. `e2e/pr/worker-cards.spec.ts` stubs fetch with `page.addInitScript`. The Electron page is shared by every test in a worker, and init scripts stay on it across reloads, so the stub kept faking `/api/tasks` and `/api/claude-code/sessions` for the tests after it. `wt-codeterm` failed every time it ran after worker-cards. The stub is now inert unless a localStorage flag is set, and the fixture clears that flag for each test.
3. Codex setup had no UI test. `qa-cc-connector-1025.spec.ts` now covers it.

## PRs merged

- #218 (50a540c5): the spec fixes above plus the new Codex status spec.

## Left open

- The `scoped` CI check on PRs never starts because GitHub refuses the job over account billing. Merges rely on local verification.
- Not covered: packaged/Electron app runs, live Codex TUI (interactive pty) runs, a Bot's LLM-driven `claude_code_start` routing against a real model, tmux fallback, and iOS.
- `ReposSettings.tsx`: the "Session terminal" select treats `interactive: undefined` as Live, but its hint text treats it as Headless. Unreachable today because `DEFAULT_CONFIG.interactive` is `true`. Cosmetic only.
- The live probes added a few `/var/folders/.../boathouse-test-*/repo` trust entries to `~/.claude.json`. They are harmless.
