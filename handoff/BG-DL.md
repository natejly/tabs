# BG-DL handoff (round 2, fix/bg-desktop-logic, head see git log)

Applies on top of 296f1e0d2 (round 1). Branch is current with origin/build (0 behind).

## Round 2
- Only change: packages/desktop/src/test/pluginModules.test.ts restored to origin/build (`git checkout origin/build -- <file>`). Reason: QF-E2 owns that file; round 1's edit conflicted in merge-tree with origin/fix/qa-qf-e2 and did not turn the tests green.
- No product files touched in round 2, so no new tests; the round 1 proof (SpokenToolHost.tsx, context.tsx, WorktreeSettings.tsx, protocol settings-registry.ts from parent 1d3ce55b5 fail 2 tests) still stands.

## Still red here by design (owned elsewhere)
- pluginModules "desktop descriptors keep their registration order", "surfaces exist for exactly the old panel/settings owners": QF-E2.
- popOut "pop-out channel set ...": desktop:downloadFile missing from POPOUT_CHANNELS (ipc.ts:67): NM-S1/NM-D1. Re-check after INT merge.

## Left (minor, not done)
- r5verify.test.ts only asserts `>=` row count; asserting each CODE_KEYS chord would be stronger.
- spokenToolHost.test.ts first test is a source-text regex check.

## Commands (round 1, still valid)
- export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH" && HEAVY_SLOTS=3 sh audit-1219/tools/heavy.sh tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000 <files>
- Round 2 verification: `git merge-tree --write-tree --name-only origin/fix/qa-qf-e2 HEAD` (see result in spec Round 2).
