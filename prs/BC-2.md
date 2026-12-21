# BC-2: an argv exec slot and hard refusals for the Bot

## What changed and why
- **Argv exec.** `Sandbox.execArgv?(agentId, argv, { as: 'screen' | 'bot', input, timeoutSec, signal, detach })` runs one program with an argument vector and no shell, so later packages (windows, clipboard, launch, a11y) never build shell strings from model text. There is no root value. Docker implementation: `docker exec [-d] [-i] [-u box|chrome] <box> env DISPLAY=:1 timeout -k 5 <1..600> <argv...>`. The `slots.ts` change is types only.
- **Password fields.** The `computer` tool refuses `type`, `type_element` (after its click), a printable `key` and a paste (ctrl+v, ctrl+shift+v, shift+Insert) when a password field is focused, or when a live browser cannot answer (fails closed). The text tells the Bot to use `request_handoff`. Tab, Escape, arrows and Return stay allowed.
- **Login click under Skip.** When nobody approves the Bot's actions (its Skip switch, or a plugin's per-chat grant), a click classified as a login is refused with a pointer to `request_handoff`. Payment and send still hit the kernel floors, unchanged.
- **Shell guard.** `DRIVES_SCREEN` also covers xclip, xsel, wmctrl, xprop, xwininfo, gtk-launch, Atspi, pyatspi, gi.repository, box-a11y and box-ax.
- **Stop.** `SandboxDisplay.input` takes Stop's signal, and the tool passes it on every call.

Findings: BC-2-1 to BC-2-7 (BC-2-2 needed no change). No edits to loop.ts, snapshot.ts, prompt.ts, http.ts, db.ts, or `HARDENING_FLAGS`.

## Tests
- New `plugins/computer/exec-argv.test.ts` (9) and `refusals.test.ts` (9), including a loop-level FakeClaude run of a Skip Bot with a scripted login click. Both files fail with the six source files restored to the parent commit (their imports do not exist there) and pass with the fix.
- Server typecheck clean. `pnpm test:scoped --no-e2e`: the only failures are three in `slots.test.ts` that also fail on origin/build.
- Not run: Docker-gated checks and the Apple backend's `exec -d` (UNVERIFIED there; a rejection returns a plain error). No Playwright spec: the e2e server has no display sandbox.

## Round 2
- `passwordGuard` now returns `unknown` (fails closed) when a live browser's `cdp()` throws; only null is `clear`. Test with a rejecting pipe.
- `keyTypesText` is an allowlist of non-text keys; any other keysym (exclam, minus, eacute, KP_Add, XF86Paste ...) counts as text. Test with the named keysyms.
- `DRIVES_SCREEN` adds ydotool, xdg-open, dbus-send.
- Proof: with the three source files at the parent, the three new or extended tests fail; with the fix 21 of 21 pass.

## Behaviour the owner will notice
- A Bot can no longer type or paste into a password field; it asks for a handoff.
- Under Skip, a login click from the Bot is refused instead of auto-approved.
- If Chromium is up but cannot be asked, the Bot's typing is held until it can (it can still use box_shell for non-GUI work or request a handoff).
- The Bot's shell asks after untrusted content when it uses clipboard, window or accessibility programs.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
