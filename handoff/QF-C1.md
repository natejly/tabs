# QF-C1 handoff (round 9, fix/qa-qf-c1, head see git log; merge 51fe94142 + fix commit)

Scope: Library/HTML content trust (spec qa/fix-QF-C1.md has all rounds).

## Round 9
- Review: qa/reviews/QF-C1-int1223.md (G-05 px count, G-16 title= count).
- Merged origin/build; conflicts packages/desktop/src/main/ipc.ts (POPOUT_CHANNELS: keep downloadFile + canvasSnippet) and main/pageDialogs.ts (import line; nativeTheme gone, jsonForScript kept).
- renderer/src/components/addressbar.css `.wtb-net` font-size: var(--t-12). renderer/src/components/WebToolbar.tsx: switch wrapped in `<Tip>` (Tip from '../ui'), same text.

## Commands (cwd packages/desktop, node 22.23.5 on PATH, via heavy.sh HEAVY_SLOTS=3)
- Guards: pnpm exec tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000 src/test/native-mac-guards.test.ts src/test/htmlCsp.test.ts src/test/privatePopupAllow.test.ts
- Before fix (merge commit): 25 pass 2 fail (G-05, G-16), log scratchpad c1-guard-before.log. After: 48 pass 0 fail.
- pnpm -C packages/desktop typecheck: exit 0. pnpm test:scoped --no-e2e: exit 0.

## Pitfalls
- zsh does not word-split a $CMD variable; pass the command words directly to heavy.sh.
- BSD sed -i needs an arg; use Edit.
- e2e not re-run this round (only CSS value and tooltip wrapper changed); last e2e: round 7, 8 passed.
