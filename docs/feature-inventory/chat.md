# Chat area inventory (QA 2026-10-25)

Verified on large-dark (plus small-light for #185/#188); server tests under Node 20. E2E = packages/desktop/e2e, UT = unit test.

| Status | PR | Feature | How verified |
|---|---|---|---|
| ✅ | #185 | Consecutive task events collapse to "Added N tasks"; single task keeps original line | e2e/pr/task-summary-line.spec.ts |
| ✅ | #188 | Shimmer status before tokens, dots only while streaming and gone after, no boat | e2e/pr/dots-streaming-only.spec.ts |
| ✅ | #14, #133 | Message bubbles when Dev mode is off; floating composer | e2e/pr/wt-crew-bubbles.spec.ts, wt-composer.spec.ts, UT bubbles.test.ts |
| ✅ | #55 | Composer plus/field/mic alignment, attach via "+" | e2e/composer.spec.ts, e2e/pr/wt-composer.spec.ts |
| ✅ | #22 | Reply quote, hover toolbar, Quote, Add to chat on selection | e2e/journeys.spec.ts journey 3, UT replies.test.ts |
| ✅ | #25 | Emoji reactions (pill, picker) and reaction-triggered hidden turns | journey 3 (UI), server reactions.test.ts |
| ✅ | #135 | Autoscroll + Jump to latest button | e2e/pr/qa1025-chat.spec.ts (new) |
| ✅ | #142 | SWR transcript cache, hover prefetch | UT chatCache.test.ts (hover prefetch itself not driven in Electron) |
| ✅ | #11 | Double-text / correction bursts, triage + side turns | journey 3, server concurrency.test.ts, steer.test.ts |
| ✅ | #11 | ask_owner question cards (multi, single, Other) | journey 3 |
| ✅ | #59, #94, #118 | Link favicons beside chat links, no flicker | e2e/pr/wt-linkicons.spec.ts, UT LinkIcon.test.ts |
| ✅ | #137 | Hold the command key for shortcut badges | e2e/pr/qa1025-chat.spec.ts (new) |
| ✅ | #126 | Cmd+K palette: minimal default, typed search, ArrowUp/Down | e2e/palette.spec.ts (updated), qa1025-chat.spec.ts; palette.test fixed on qa1025-settings |
| ✅ | #10 | genui ui_render cards, goldens, live streaming card, panel | e2e/genui.spec.ts (31), journey 4, UT genui*.test.ts. Regression found and fixed: live card was Dev-mode only |
| ✅ | #30 | Routing tiers, run_in_background | server tiers.test.ts, routing.test.ts |
| ✅ | #13 | Bot onboarding intro | journey 1, server onboarding.test.ts |
| ✅ | #75 | Agent actions as centered sysline in chat | e2e/pr/wt-mem-eventlines.spec.ts |
| ✅ | #101 | Stock acknowledgements hidden | e2e/pr/wt-ackfix.spec.ts |
| ✅ | #146, #183 | Crew replies, crew sender avatar at top of run | e2e/pr/crew-fix.spec.ts, crew-avatar-top.spec.ts |
| ✅ | P2 | A lone owner message does not wait out the burst window | server speed.test.ts (robust timing) |
| ✅ | - | Right-click menus fit the window | e2e/menus.spec.ts (updated for Dev-gated crew menu, red Delete) |
| ⚠️ | #150, #155, #170, #177 | iOS chat parity | needs a device |
| ⚠️ | - | prompt budget (all plugins + full memory) | server promptbudget.test.ts FAILS: 15271/15025 tokens vs 15000 budget (plugin growth, not chat-specific) |
