# QA 2026-10-25 — shard 3: chat UI

Base: origin/build at fae80e37 (later merged up to include #218/#219). Headless only: unit tests plus Playwright/Electron against a throwaway fake-provider server (own port/data root), not the owner's app. No packaged build.

New spec: `packages/desktop/e2e/pr/qa-chat-ui-1025.spec.ts` (passes on large-dark and small-light).

| Area | Result | Evidence |
|---|---|---|
| Shimmer status before tokens, typing dots only while streaming | PASS | `typing.test`, `dots-streaming-only.spec`; no `.typing-row` left after the turn |
| Shimmer label larger (15px = reply body), inline with the reply bubble's left edge | PASS | new spec test 1: font-size 15px equals `.assistant .md p`, left edge within 4px of the `.assistant` bubble (shimmer is 17px left of the text inside the bubble, by design) |
| No trailing ellipsis on shimmer labels | PASS after fix | stale `activity.test` and `seamless.test` still expected "…" (fixed); new spec asserts no `…`/`...` |
| Composer: no Stop button; Send steers mid-turn | PASS | `chatSend.test`, new spec test 2 (aria-label "Send to the running turn", no /stop/i button) |
| Typing "stop" aborts | PASS after fix | **bug:** `stop!`, `Stop.`, `nvm.` were sent as steers instead of aborting (trailing punctuation). Fixed in `isStopIntent`; new spec sends `stop!` and the turn ends early |
| Live-voice button when empty, Send when typing | PASS after fix | **bug:** in push-to-talk mode the primary "Start live voice" button did nothing (`onClick` returned when `push`). It now has the same hold handlers as the mic. New spec test 3 |
| Dictation not chunking | PASS (unit only) | `talkfast`, `dictateHold`, `talk/appleStt`, `endpoint` tests pass. **Gap:** the 6 `src/main` and `src/renderer/src/lib/talk` tests were never in desktop `pnpm test`; the glob now includes them. PTT inserts into the composer (stale `voice.spec` fixed). Live mic not tested |
| Citation markers (no raw `citeturn`) | PASS | `redact.test`; new spec test 4 sends `citeturn0search1turn0search3` and a PUA-delimited marker, and the rendered reply has neither |
| Task summary line, no duplicates | PASS after fix | **bug (latent):** `noteTodos` matched tasks only by id, so a re-sent list with new ids repeated "Added N tasks" and a reused id with new content hid "New task". Created is now content-based, completed falls back to content. Regression in `eventline.test`. `task-summary-line.spec` was order-dependent (fixed) |
| Living avatars | PASS after fix | `avatarMotion`, `avatarParts`, `living-avatars.spec`. **bug:** `usePanel` (reached via `useSpeaking`) had no `getServerSnapshot`, so a server render of an avatar threw (`approvalCard.test` failed). Fixed |
| Ambition plan line | PASS | `planCard.test`, `ambition.test`, `feat-ambition-core.spec` (one muted line, verdict chip, expands) |

## Other fixes
- `styles.css` defined `@keyframes shimmer` twice; the text-shimmer one overrode the skeleton one, so skeleton loaders never animated. The text version is now `shimmer-text`.
- `pluginHost.test` More menu list went stale with #216 (Routines, New routine).
- Fake provider echo cap raised from 200 to 1000 chars, so long prompts give a real busy window in e2e.

## Still failing / not covered
- `palette.test` "settingsEntries: empty by default, Dev mode pages gated" fails on build already (known since #126). Not touched.
- Not covered: live microphone dictation, iOS, the packaged Electron app.

Totals at the end: desktop unit 752/753, server scoped 79/79 + eventline 4/4, typecheck clean, e2e 13/13 on large-dark.
