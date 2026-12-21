## P01 (rest) Keep the Mac awake while work runs
First pass: PR #1606 (desktop powerSaveBlocker from agent runs, keepAwake, Power profile Balanced / Battery saver).

**Built in this pass**
- automation-30 / remote-devices-50: coding sessions and workers mid-turn now hold the blocker (desktop main follows the `task` SSE channel, seeded from /api/tasks; idle, waiting-for-owner, stalled tasks and shells do not). A headless Mac server (no desktop host) holds `caffeinate -i -w <pid>` through the new `keepawake` server plugin, 60 s release grace.
- settings-misc-40: Performance profile (ignores battery), "Pause background work when locked", "Pause background work in Low Power Mode" (macOS `ioreg` / `pmset -g`), all applied to retrieval indexing; PowerWatch re-kicks the queue on any change.

**Left out**
- settings-misc-40 interval fields (git fetch, provider health, host power monitor): Tabs has no such background pollers to tune (only the 60 s PowerWatch). No allowed reason number applies; nothing exists to gate.

**Settings added:** powerProfile now balanced | performance | battery (default balanced); pauseWhenLocked true; pauseWhenLowPower true. Registry ids general.pause-locked, general.pause-low-power.
**Tests:** keepAwake.test.ts (busy tasks), keepawake/awake.test.ts, power.test.ts (parsers, policy); settings-registry.test.ts counts updated (stale on build).
**QA later:** run a coding session unattended and check `pmset -g assertions`; release after the session idles; headless server holds caffeinate; lock the screen / Low Power Mode pauses indexing and resumes; Performance on battery keeps indexing.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
