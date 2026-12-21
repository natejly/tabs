# MA-2 handoff (applies to feat/ma-2-other-server at fa9bf5343, merged with origin/build 2b054bbe1)

Spec: qa/fix-MA-2.md (rounds 1 to 4). Latest review: qa/reviews/MA-2-int1223.md.

## State
- Rounds 1 to 3: hosted OpenAI-compatible "Other server" work, all in plugins/local/ plus the Settings form (see spec).
- Round 4: only blocker was guard G-17 (raw select). Fixed in pages/SettingsAdvanced.tsx: Preset picker is now ui `Select` (import added from '../ui').

## Verified (round 4)
- native-mac-guards: `cd packages/desktop && HEAVY_SLOTS=3 sh audit-1219/tools/heavy.sh pnpm exec tsx --test --test-timeout=120000 src/test/native-mac-guards.test.ts` -> 27 pass. On the pre-fix file: G-17 fails (26 pass, 1 fail).
- `pnpm --filter @boathouse/desktop typecheck` ok; `pnpm test:scoped --no-e2e` ok.

## Pitfalls
- Guards' baselines only go down. Never add a raw select; use ui Select.
- No heredocs in the shell (tool-guard).
