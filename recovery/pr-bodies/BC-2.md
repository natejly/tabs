BC-2: argv exec slot and password and login refusals

## Summary
- BC-2-1: new `Sandbox.execArgv?(agentId, argv, { as: 'screen' | 'bot', input, timeoutSec, signal, detach })` runs one program with an argument vector and no shell, so later packages never build shell strings from model text. There is no root value. The Docker implementation is `docker exec [-d] [-i] [-u box|chrome] <box> env DISPLAY=:1 timeout -k 5 <1..600> <argv...>`. The `slots.ts` change is types only.
- BC-2-3, 4: the `computer` tool refuses `type`, `type_element`, a printable `key` and a paste when a password field is focused, or when a live browser cannot answer (fails closed: only a null answer is clear). The text points the Bot to `request_handoff`. Tab, Escape, arrows and Return stay allowed. `keyTypesText` is an allowlist of non-text keys, so any other keysym counts as text.
- BC-2-5: when nobody approves the Bot's actions (its Skip switch, or a plugin's per-chat grant), a click classified as a login is refused with a pointer to `request_handoff`. Payment and send still hit the kernel floors, unchanged.
- BC-2-6: the shell guard `DRIVES_SCREEN` also covers xclip, xsel, wmctrl, xprop, xwininfo, gtk-launch, Atspi, pyatspi, gi.repository, box-a11y, box-ax, ydotool, xdg-open and dbus-send.
- BC-2-7: `SandboxDisplay.input` takes Stop's signal and the tool passes it on every call. BC-2-2 needed no change.

## Tests
- New: `packages/server/src/plugins/computer/exec-argv.test.ts` (9 tests) and `refusals.test.ts` (including a loop-level FakeClaude run of a Skip Bot with a scripted login click).
- Review 2: exec-argv and refusals tests plus a probe: 22 pass, 0 fail (21 of 21 without the probe).
- Review 2: `pnpm --filter @boathouse/server typecheck` (heavy.sh): no errors.
- Review 2: `pnpm test:scoped --no-e2e`: 80 tests, 72 pass, 3 fail, 5 skipped. The 3 failures are in `slots.test.ts` ("workflows" plugin in provider lists) and also fail on build.
- Proof: with `password.ts`, `tool.ts` and `tools.ts` restored to the round 1 commit, 3 of the tests fail; with the fix all pass.
- Not run: Docker-gated checks and the Apple backend's `exec -d` (unverified there; a rejection returns a plain error). No Playwright spec: the e2e server has no display sandbox.

## Review
- `audit-1219/qa/reviews/BC-2-1.md` (changes: `passwordGuard` failed open when the browser threw; `keyTypesText` missed named printable keysyms) and `BC-2-2.md` (pass).
- Passing verdict: review 2, head b1fe6af11. The branch head is b1fe6af11, so it equals the reviewed head.
- At review 2 the branch was 14 commits behind build; `git merge-tree` is clean.

## Notes
- Behaviour the owner will notice: a Bot can no longer type or paste into a password field and asks for a handoff; under Skip a login click from the Bot is refused instead of auto-approved; if Chromium is up but cannot be asked, the Bot's typing is held until it can (box_shell still works for non-GUI work); the Bot's shell asks after untrusted content when it uses clipboard, window or accessibility programs.
- Scope: no edits to loop.ts, snapshot.ts, prompt.ts, http.ts, db.ts or `HARDENING_FLAGS`.
- Open minor items: `shift+KP_Insert` (pastes on X) and `super+v` are treated as non-text; `DRIVES_SCREEN` is case-sensitive and a heuristic that misses encoded program names.
- Merge order: this is the base slot for the later computer-use packages (windows, clipboard, launch, a11y). Merge build into the branch before merging.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
