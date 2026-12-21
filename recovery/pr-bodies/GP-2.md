GP-2: new Bots start general, coding plugins opt in

## Summary

- The agent is general purpose by default: a new Bot starts without the six coding plugins (claude-code, codex-cli, grok-cli, cursor-cli, acp-engine, code-mcp). Pull requests live only in coding tabs, as the owner asked.
- New generic manifest flag `PluginManifest.optIn?: boolean` (server plugins/types.ts). `defaultIds()` skips `optIn` plugins (the `extraDefaults` test seam can still add one), and `defaultOn` returns false for them, so the Apps page says "Off for new Bots" and the corefold invariant holds.
- `optIn: true` is set on the six coding plugins. `defaultEnabled: true` stays on all six, so `expected()` and `syncInstalled` behave as before.
- `syncInstalled` first boot: a Bot holding the general set (the old default set minus the `optIn` ids) also counts as untouched.
- The Coding template moves last in the New Bot picker (order only).
- No stored Bot is rewritten: existing Bots keep the six. The one-time "Make Tabby general" toast belongs to GP-6b.

## What the owner will notice

- A new Bot has no coding plugins. Settings > Connections shows "Off for new Bots" on the six, and the Coding template is last in the picker and still enables Claude Code.
- A "Not connected: Claude Code" line in a general chat is by design. The line (prompt.ts, built from registry.ts `notEnabled()`) is the generic list of suggestable plugins a Bot does not have, so the Bot can offer to turn one on. GP-3 added a separate repo hint for a Bot with a known repo and left this line alone. Optin test 7 pins it (decided in audit-1219/qa/reviews/GP-2-main5.md).
- Owner-started coding sessions are unaffected: no engine reads the Bot's list (the main Bot hosts them).

## Tests

- server `plugins/optin.test.ts` (10 tests): starting list, manifest pins, stored Bots keep the six, the `defaultIds` seam, first-boot untouched detection (including a pre-GP-2 default-list Bot, pinning `defaultEnabled`), the prompt's not-enabled and needs-connecting lines, Apps rows, engine `admit`, code-mcp `forSession` and `agentOff`.
- server `plugins/claude-code/ownerstart.test.ts`: an owner start works when no Bot has claude-code.
- e2e `packages/desktop/e2e/pr/feat-gp-2-general-default.spec.ts`: the first Bot has no coding app, the Connections badge, the Coding template, the template picker order. It also emulates Increase Contrast and Reduce Transparency in its own test window.
- Test decision: `makeCtx` (server testutil.ts) passes `extraDefaults: ['computer', ...CODING_FAMILY]`, so the suite's Bots keep the six and about 30 tests in 15 files and two goldens stay unchanged. Tests that want production defaults set `ctx.plugins.extraDefaults = []`.
- `npx tsx --test --test-timeout=120000 optin ownerstart corefold` from packages/server: 45 pass, 0 fail (review 5).
- Typecheck, server and desktop (`tsc --noEmit`, desktop with tsconfig.web.json): exit 0. `pnpm test:scoped --no-e2e`: 46 pass, 0 fail.
- Fail without the fix: with registry.ts, types.ts and the six manifests taken from build, optin.test.ts gives 3 pass and 8 fail.
- e2e on the head: 2 of 2 pass in small-dark (the reviewer's own run); the fixer also ran small-dark, large-dark, small-light and large-light, 2 of 2 each.

## Review

- audit-1219/qa/reviews/GP-2-1.md to GP-2-4.md (changes; the last found only a check never run), GP-2-main5.md (main-session note: the by-design decision and the e2e run), GP-2-5.md (pass at bbb28d9a6).
- Review 5 covered head bbb28d9a6, which is the branch head. build is an ancestor of it and it merges cleanly.
- **Integration (INT-1226).**
  - Tested merged on build 05f2bb194 with seven other packages; the merged tree is b7e9537ec.
  - No test fails only on the merged tree. The feat-gp-2-general-default spec passes (small-dark), and optin passes 11/0. The two ownerstart failures have the same names as on build.
  - NM-S1 and LG-TABS, which came before it in the test order, are held for small fixes, so GP-2 lands directly after BG-SV3. The next integration batch runs the full base suites on the resulting build.
  - It lands as a merge commit pinned to bbb28d9a6.

## Notes

- Screenshots are in audit-1219/qa/shots/GP-2/ (templates, connections, connections-contrast and connections-transparency, small and large, dark and light). The "Off for new Bots" badge fits at 900x600 and is legible in every mode.
- The clipped settings-search placeholder in the Connections shots belongs to NM-I1 (Settings), not this package.
- Review minor: the reviewer ran only small-dark e2e; the other three projects rest on the fixer's logs.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
