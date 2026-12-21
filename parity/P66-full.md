# P66 rest: iOS Live Activities, widgets and OS entry points

Branch feat/parity-p66-rest (first pass: #1572). Rows remote-devices-35, -36, -37, -39. Verify level: needs_account (unverified; no Simulator or device run).

## Built in this pass
- remote-devices-35 (Live Activity): one activity per running Bot (was one for all); phases starting / running / waiting approval / waiting input / completed / failed / stale (`AgentPhase`); finished results stay 15 minutes (`dismissalPolicy .after`), unfinished work goes stale after 10; tap opens the Bot's chat. Background updates: new server plugin `liveactivity` (APNs token auth, ES256 JWT, HTTP/2, `content-state` matching the app), phone hands over each activity's push token (`PUT /api/live-activity/token/:agentId`), owner saves team id, key id, bundle id and .p8 key (`PUT /api/live-activity/config`, owner only, key sealed). Plugin off by default; unverified, no real push sent. Failed phase comes from the server (error entry before the run ends).
- remote-devices-36 (Agent Activity widget): adds the accessory-rectangular size, stale marking after 10 minutes ("Out of date, open Tabs"), per-run phase icons and labels, tap opens Tabs, widgets reload whenever the app publishes fresh numbers.
- remote-devices-37 (usage widget): new "Subscription usage" widget (Claude and Codex plan limits from `GET /api/usage/limits`): configurable Provider (Both/Claude/Codex) and Limit (Both/Session/Weekly), sizes small, medium, large, extra large, lock-screen rectangular. The old today's-spend widget stays as "Spend".
- remote-devices-39 (OS entry points): quick actions are now New Bot plus the three most recently active Bots (dynamic, replaces the static "Ask the main Bot"); startup crash and hang reports (MetricKit) kept on the phone and listed under Settings > Diagnostics with share and clear.

## Left out
- remote-devices-39, universal links (Associated Domains): reason 3, needs a real domain and a paid team; the handler and the `/open` parser are built and the entitlement stays a placeholder (`applinks:example.invalid`).
- remote-devices-35/-37, Android live updates and Android widget: reason 1, DECISIONS.md question 8 (Android out of scope).
- Row 38 (agent-made widgets) is not in P66 (P122, merged).

## Settings added
None in the registry. Server: plugin `liveactivity`, default off, own config route (no key stored until the owner saves one). iOS: Settings > Lock screen > Live Activity (default off, unchanged); new Diagnostics page.

## Checks
- `swift test --filter ActivitySnapshotTests` (4 tests), xcodebuild generic simulator build succeeded, server `tsc` 17 errors = baseline, `liveactivity.test.ts` 3 pass. Plugin contract suite failures are the baseline ones.

## QA later
- Signed build with App Group + Live Activities: start two Bots, expect two cards, finished one stays 15 minutes; approval wait shows "Needs your approval".
- Save an APNs key (sandbox for dev builds), background the app, expect lock-screen updates; 410 drops the token.
- Add the Subscription usage widget in each size, switch Provider and Limit; Agent Activity on the lock screen.
- Long-press the icon: New Bot plus 3 recents. Settings > Diagnostics after a forced crash on a device build.

Merged during the owner's QA skip (2026-12-19); QA pending before install.
