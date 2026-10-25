# Feature inventory: coding / Claude Code / Codex (QA 2026-10-25)

Unit = `packages/server/src/plugins/claude-code/*.test.ts`, `codex/run.test.ts` (191+ tests pass). E2E = `packages/desktop/e2e/pr/*.spec.ts` (large-dark + small-light).
Real = `packages/server/scripts/qa-real-claude.ts` (real `claude` CLI, isolated ctx + temp repo).

| Status | PR | Feature | How verified |
|---|---|---|---|
| ✅ | #1 | Cost budget gate before a Claude Code session (429, audited) | runner.test.ts (budget) |
| ✅ | #5 | iOS phone routes for coding terminals (device may type/resize, others 403) | termroutes.test.ts |
| ⚠️ | #5/#176 | iOS app slice / Terminals panel | needs device, not run |
| ✅ | #23 | Claude Code as an app; first-use repo picker (pick_repo card), connect deep links | tools.test.ts, pickrepo via tools tests; connect-flow e2e not rerun (no spec in e2e/pr) |
| ✅ | #24 | Bot-run sessions, permission modes (ask/auto/allowed), Approve/Deny cards, Always never flips mode | perms.test.ts |
| ✅ | #24 | skipPermissions / bypass never passed to the CLI | term.test.ts (claudeArgs/assertSafeArgs), Real run used ask mode |
| ✅ | #29 | Bot pane: Details workers + Coding tab | worker-cards.spec.ts, qa journey 6 |
| ✅ | #31/#32 | Claude binary: override > bundled SDK binary > installed CLI > shell/common paths, cache | cli.test.ts |
| ✅ | #100/#104 | Coding terminal + chat bubbles; plugin on/off follows Apps/More/Settings, stops no sessions | wt-codingplugin.spec.ts (passes alone and repeated; failed once when run after other specs in the same worker, 404 console noise from a prior spec, not reproducible) |
| ✅ | #108 | Orchestration v2: worker tree (status), turnId guard, quiet notes, claude_code_wait | runner.test.ts, tools.test.ts |
| ✅ | #162/#167/#172 | Live CLI terminal default; coding session cards; Terminal default view | coding-live-cli.spec.ts, live-cli-default.spec.ts |
| ✅ | #173 | Claude Code as the real live TUI | Real run |
| ✅ | #189 | node-pty real pty; typeable; websocket xterm; tmux fallback; one tab per session | term.test.ts (real pty), NEW termroutes.test.ts real-pty ws round trip, live-tui-attach.spec.ts |
| ✅ | #190 | Codex detection: installed / signed-in state, codex_run refuses when signed out | NEW run.test.ts (stub bin), NEW qa1025-coding.spec.ts (Apps page copy) |
| ✅ | #191 | Background workers as session cards (Details), click goes to Coding | worker-cards.spec.ts |
| ⚠️ | #191 | iOS BotEditorView workers section | device only |
| ✅ | #192 | Hooks handshake: leaves "Starting", trust prompt -> waiting, permission prompt -> waiting + report, Stop -> idle + report | runner.test.ts, Real run |
| ✅ | #192 | Resume after stop, final report to Bot | Real run |
| ✅ | merge | Merge queue / QA / push / recover | merge.test.ts |
| ✅ | #108 | Journey 6 (Subagents + Coding tabs) | e2e/journeys.spec.ts updated: tabs only while work runs, terminal replaces .code-activity |
