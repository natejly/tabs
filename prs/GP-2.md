# GP-2: new Bots start general

Branch feat/gp-2-general-default, stacked on fix/qa-qf-e2 (merged again in round 2, plus origin/build). Spec: audit-1219/qa/fix-GP-2.md. Findings 1 to 7.

## What changed and why
- `PluginManifest.optIn?: boolean` (server plugins/types.ts), a generic flag. `defaultIds()` skips `optIn` plugins (the `extraDefaults` test seam can still add one). `defaultOn` returns false for `optIn`, so the Apps page says "Off for new Bots" and the corefold invariant holds.
- `optIn: true` on claude-code, codex-cli, grok-cli, cursor-cli, acp-engine, code-mcp. `defaultEnabled: true` stays on all six, so `expected()` and `syncInstalled` behave as before.
- `syncInstalled` first boot: a Bot holding the general set (old set minus `optIn` ids) also counts as untouched.
- Coding template moved last in the New Bot picker (order only).
- No stored Bot is rewritten. Existing Bots keep the six. The one-time "Make Tabby general" toast is GP-6b's.

## Behaviour the owner will notice
- A new Bot has no coding plugins; Settings > Connections shows "Off for new Bots" on the six; the Coding template is last and still enables Claude Code.
- By design, a new Bot's prompt lists "Claude Code (claude-code)" in its "Not connected:" line (finding 7). That line (prompt.ts, from registry.ts `notEnabled()`) is the general line for every suggestable plugin a Bot does not have, so the Bot can offer to turn one on. GP-3 added a separate hint for a Bot with a known repo and left this line alone. Pinned by optin test 7.
- Owner-started coding sessions are unaffected: no engine reads the Bot's list (the main Bot hosts them).

## Test decision
`makeCtx` (server testutil.ts) now passes `extraDefaults: ['computer', ...CODING_FAMILY]`, so the suite's Bots keep the six, as they keep computer. About 30 tests in 15 files use a default Bot as a coding Bot, and two goldens (approval, snapshot) depend on it; this keeps every assertion and golden unchanged. Tests that want production defaults set `ctx.plugins.extraDefaults = []`. Production Bots are tested in optin.test.ts and in the ownerstart.test.ts case below.

## Tests
- server plugins/optin.test.ts (10 tests): starting list, manifest pins, stored Bots keep the six, `defaultIds` seam, first-boot untouched detection, a pre-GP-2 default-list Bot still untouched (pins `defaultEnabled`), the prompt's not-enabled and needs-connecting lines, Apps rows, engine `admit`, code-mcp `forSession`/`agentOff` same answer.
- server plugins/claude-code/ownerstart.test.ts: owner start works when no Bot (main included) has claude-code.
- e2e packages/desktop/e2e/pr/feat-gp-2-general-default.spec.ts: first Bot has no coding app, Connections badge, Coding template, template picker lists Coding last.
- Fails-without-fix: optin tests 1, 2, 4, 5, 7, 8 fail with registry.ts, types.ts and the six manifests at the parent (ee7b23e90). Round 2: flipping claude-code `defaultEnabled` to false fails tests 2 and the first-boot pin.
- Baseline failures unchanged (7 in `test:scoped --no-e2e`: browsermcp wiring x2, import closure (e), slots x3, catalog states).

- Round 4: merged build (INT-1); `optIn` and `autoEnable:false` both honoured (optin test 5); scoped tests 46 of 46.

- Round 5: final head is the commit named in handoff/GP-2.md. The e2e spec ran on it through heavy.sh in small-dark, large-dark, small-light and large-light: 2 of 2 pass each (logs scratchpad/gp2-r5-e2e2-{small,large}-{dark,light}.log, head hash on line 1). The spec now also emulates Increase Contrast and Reduce Transparency (CDP media emulation, own test window only).

## Screenshots
audit-1219/qa/shots/GP-2/: templates-{small,large}-{dark,light}.png, connections-{small,large}-{dark,light}.png, connections-contrast-*.png and connections-transparency-*.png (the "Off for new Bots" row under Increase Contrast and Reduce Transparency). All opened and checked: the badge fits at 900x600 and is legible in every mode.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
