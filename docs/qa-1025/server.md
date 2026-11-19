# QA 2026-10-25: server, API, agent and tool flows, autonomy, dashboards

Headless shard on branch `qa-server-1025`, cut from `origin/build` at fae80e37. No packaging, no app build, no device install, no Electron. Node 22.

## Results

| Feature | Check | Result |
|---|---|---|
| Server typecheck (and protocol, desktop) | `pnpm typecheck` | Pass |
| Full server unit suite | `tsx --test` over all 229 server test files | Before: 2046 pass / 22 fail. After #220: 2066 pass / 2 fail (promptbudget only) / 15 skipped |
| HTTP/API shell | Throwaway server on port 4791 with its own data root: settings, agents, plugins, inbox, audit, library | Pass: every route returns 200 with the token and 401 without it. `POST /api/undo/<bad>` returns a clean "Nothing to undo" (404) |
| Agent loop and tool pipeline (rounds, H2 repeat guard, H3 denials, steering, subagent caps) | `loop`, `proactive`, `persistence`, `steer`, `concurrency` tests | Pass after #220. The H2 tests were stale: #199 raised the caps to 40 per tool and 30 subagent rounds |
| Autonomy: reversible in-scope actions auto-run (decide) | `autonomy.test.ts` `gateDecision` plus the replay cases | Pass |
| Autonomy: one-line summary plus Undo | `undo.test.ts` (routine_create records undo, model told "Undo available for 30 min", expiry, double undo) | Failed on build: the test harness crashed. Fixed in #220, now Pass |
| Autonomy: sends, invites and tainted turns still ask | `autonomy.test.ts` replay | Pass. Gap fixed: tainted routine_create/update had been auto-running, see Bugs |
| Fuzzy reminders are created, not offered (#208, act-then-tell) | `plugins/proactive/proactive.test.ts` | Pass after a stale-test update |
| Dashboard request → live canvas | `personas/scenarios.test.ts`, `canvas/*.test`, `docs.test`, the prompt guides | Pass after #220. Two conflicts fixed, see Bugs |
| Core stays generic | `hooks.test.ts` core-clean | Failed on build (#212 put canvas wording in `prompt.ts`). Fixed in #220 |
| Prompt budget ≤ 15000 tokens | `promptbudget.test.ts` | **Fail** (15974 anthropic / 15737 openai). This overage was already on build, left open |
| Snapshot golden | `snapshot.golden.test.ts` | Regenerated in #220 (4 changed prompt lines) |

## Bugs found and fixed (PR #220, merged at 5c2f8818)

1. **Core-clean violation.** #212 added a dashboard/canvas sentence to core `prompt.ts`. That rule now lives in the docs plugin guide, and the canvas guide already says "Dashboards are canvases".
2. **Generative UI contradicted the dashboard rule.** When the opt-in genui plugin was on, UI_GUIDE told the model to draw dashboards with `ui_render` (an in-chat table or chart) and kept canvases for games. Its guide and tool descriptions now send dashboards, trackers, live views and pages to `canvas_create`.
3. **Tainted turns could create routines without asking.** Under High autonomy, a turn that had just read untrusted content (email, web) could create or update a routine silently, which works as persistent prompt injection (autonomy audit item 7). `routine_create` and `routine_update` now have `gateWhenTainted`, and a replay case covers it.
4. **Undo tests crashed.** `makeCtx` re-registered built-in plugins passed as extras, and since #211 that throws "table outcomes declared twice". The fix is in the harness only.
5. **ctxindex eval scored 11/12.** The always-on ambition note was being read as part of the question. The eval now strips it.

The other failures were tests left stale by intentional changes: #141 (google default-on), #190 (codex), #199 (caps), #208 (prompt wording, fuzzy remind), #211 (always-on ambition sorts first) and cb4c7168 (no ellipsis in status labels).

## Left open

- **Prompt budget over 15000.** The biggest parts are context block 3 (4499), persona and plugin guides (2300) and the product prompt (2023). Someone needs to choose between trimming and raising the budget.
- **Routines made by the reminder hook have no Undo button.** The routines `notes` hook creates "remind me…" routines outside a tool call, so they get no `undo` record. The model is told to say "they can delete it". Audit B4 calls for AUTO+UNDO here.
- **The fresh-install autonomy display is inconsistent.** Settings reports `autonomy: high`, but the stored per-surface modes are still the old defaults (host_* = needs-approval). Behaviour follows High, because `decide` overrides the modes, but Dev mode shows the stale per-surface values.
- **The scoped CI check fails after 2 s with no log.** It fails before any tests run; this is infra, not code. PR #220 was merged with `--merge` (no admin).
- Not covered here: the Electron canvas e2e (`canvas.spec.ts`), because this shard did no app build, and dashboard→canvas with a live model. The rule is only verified in the prompt text and with the scripted fake model.
