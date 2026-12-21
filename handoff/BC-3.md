# BC-3 handoff (round 5, feat/bc-3-input-windows, see git log for head; code commit 4586bb08d + golden commit after it)

## Files
- packages/server/src/plugins/computer/tool.ts: password guard (`keyTypesText`, `heldKeys`, keydown/keyup branch), NO_XCLIP text.
- packages/server/src/plugins/computer/docker-display.ts: `xdotoolSteps` splits key commands.
- packages/server/src/plugins/computer/windows.ts: computer_window, NO_TOOL text.
- Tests: input-actions.test.ts (25), windows.test.ts, computer-tool, image-bc3, docker-display, exec-argv.
- packages/server/src/snapshot.golden.json: regenerated round 5 (68 -> 69 more tools only).
- Spec audit-1219/qa/fix-BC-3.md (rounds 1-5). PR body audit-1219/prs/BC-3.md. Reviews qa/reviews/BC-3-*.md.

## Round 5
- Merged origin/build 05f2bb194 (0b5a43eaa), clean.
- Golden snapshot failed on merged head because of the new computer_window tool; regenerated, diff is two numbers.
- Added image :2 tests (clipboard_write no xclip; window focus/close/maximize/resize no wmctrl).

## Commands (node22 PATH; logs in /private/tmp/claude-501/s/466517303421/scratchpad)
- Computer tests: cd packages/server; HEAVY_SLOTS=3 sh audit-1219/tools/heavy.sh pnpm exec tsx --test --test-timeout=120000 <files> -> 89 pass (bc3r5-t.log).
- Typecheck: pnpm --filter @boathouse/server typecheck -> 0 (bc3r5-tc.log).
- test:scoped --no-e2e -> 112 tests, 3 fail = slots.test.ts, on build's list (bc3r5-sc.log).
- golden + loop: bc3r5-gl.log (golden only failure) then UPDATE_GOLDEN=1 (bc3r5-gu.log), rerun pass (bc3r5-g2.log).
- e2e small-dark bc-3-input-windows.spec.ts: 1 passed (bc3r5-e2e.log). Head fc115b7fe pushed.

## Left
- Owner: pnpm box:build then Update in Settings > Computer, then real-box checks (xclip -i under exec, mousepad, gtk-launch, xdotool shapes).
- BC-4: middle-button mouse_down/up PRIMARY paste unguarded; heldKeys/listed not cleared on Bot delete/restart/turn end; key_up exact-name match; SINGLE_KEY accepts command words.

## Pitfalls
- heavy.sh queues 10+ min; electron build + e2e took over 10 min.
- Adding a tool changes snapshot.golden.json; regenerate with UPDATE_GOLDEN=1 from packages/server.
