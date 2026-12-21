
## Round 1 review: fix/base-green-daemon-protocol (PR #1520)
Verdict: approve.
- watchdog.test.ts: `ps -o stat=` matching /s/ asserts session leader (BSD and procps); a non-setsid child would fail it. Same property, no product change.
- spawnreg.test.ts: the live notEqual is linux-only because macOS lstart has 1 s resolution. The new darwin stub (lstart +1 s gives a different identity) keeps the assertion that a reused pid is distinguishable. Not weakened.
- display.js: regenerated output only; the displayWeb test is unchanged and passes. The diff is the scrubSecrets path rule and the openText/flowStep helpers, matching the generator source.
- scripts/test-scoped.mjs: one extra line that selects displayWeb.test.ts when its inputs change. Small, unrelated to the fix, harmless; acceptable.
- Re-ran spawnreg+watchdog (10 tests, 8 pass, 0 fail, 2 linux skips) and displayWeb (1/1). Daemon and protocol tsc --noEmit clean. The baseline logs show exactly these 3 failures, so no new failures expected.
- Nothing left unfixed.
