# Feature inventory: sidebar / bots / crews (QA 2026-10-25, origin/build 5a1abcbc)

Spec files: `e2e/pr/qa1025-sidebar.spec.ts` (new), `e2e/menus.spec.ts`, `e2e/journeys.spec.ts`, plus the pr specs named below.

| Status | PR | Feature | How verified |
|---|---|---|---|
| ✅ | #183 | Crew chat: sender avatar top-left, first bubble of a run only | e2e/pr/crew-avatar-top.spec.ts (large-dark, small-light) |
| ✅ | #178/#177 | Crew sender runs: name on first bubble, dots only while streaming | e2e/pr/wt-crew-bubbles.spec.ts |
| ✅ | #146 | New crew dialog creates a crew; ⌘I crew pane lists Members | e2e/pr/crew-fix.spec.ts, qa1025-sidebar.spec.ts |
| ✅ | #146 | Crews reply to an owner message (fake provider) | qa1025-sidebar.spec.ts (sender-name appears), crew-avatar-top.spec.ts, server crew.test.ts |
| ✅ | #149 | Full Bot right-click menu (Edit, Pin, Move to crew, New chat, Hide, Archive, Replace, red two-step Delete) | qa1025-sidebar.spec.ts, menus.spec.ts (fixed stale Delete expectation) |
| ✅ | #21/#9 | Crew right-click menu (Color, Rename, Ungroup, Delete crew), Dev mode only | menus.spec.ts (stale: now toggles Dev mode first) |
| ✅ | #160 | Hidden bots: Hide from sidebar, Hidden section restore on click, ⌘K restore | qa1025-sidebar.spec.ts |
| ✅ | #137 | ⌘1-9 open Bots in rail order, data-shortcut badges | qa1025-sidebar.spec.ts (⌘1), src/test/shortcuts.test.ts, rail.test.ts |
| ✅ | #157/#29 | ⌘I bot pane toggles, tabs, Hide details | qa1025-sidebar.spec.ts, wt-finalqa.spec.ts (fixed strict-mode "Screen" vs "Full screen") |
| ✅ | #98/#27 | More menu: New bot / New crew entries and dialogs | e2e/pr/wt-more.spec.ts (stale Meetings expectation removed) |
| ✅ | #139/#18 | New bot dialog: recommended tools pre-checked; journey 1 intro interview; journey 2 sidebar collapse/expand | wt-newbot-tools.spec.ts, journeys.spec.ts 1 and 2 |
| ✅ | #94/#144 | Squircle avatars / icon radius on sidebar rows | wt-iconround.spec.ts |
| ✅ | #13 | Bot onboarding intro | journey 1, src/test/onboardingBot.test.ts |
| ✅ | #146/#144 | CrewAvatar, crew model, bot ids | src/test/crew.test.ts, botid.test.ts, server crew*.test.ts, botid*.test.ts |
| ✅ | #136 | Details pane empty state ("Nothing here for now") | observed in journey 6 failure snapshot |
| ⚠️ | #29/#162 | Bot pane Subagents/Coding tabs (only while active) | journeys.spec.ts journey 6 is STALE: expects finished subagent tasks and `.code-activity` (tabs now show only while running; live CLI terminal since #172). Seeded-running variant is flaky (server reaps fake running tasks). Left as-is, needs rewrite by coding/subagent owner |
| ⚠️ | #21 | Sidebar drag-to-rail snap | tiles.spec.ts / splitters.spec.ts not run (drag code under split-drag-fix2, skipped per brief) |
| ⚠️ | #165 | Bot icon animation by state | src/test/avatarMotion.test.ts passes; visual not checked |
| ⚠️ | #148/#153/#139/#115 | iOS crew rows, row menu, create bots | needs device/simulator |
