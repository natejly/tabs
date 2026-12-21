# BC-2: An argv exec slot and hard refusals for the Bot

Spec only. No product code changed. Checked against origin/build f1961cda9 (the worktree's base; the design was built from the same commit, so no line has moved). Paths: `P/` = `packages/server/src/plugins/computer/`, `S/` = `packages/server/src/`.

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/bc-2`, branch `feat/bc-2-argv-refusals`. Design: `audit-1219/design/bot-full-control.md`, section BC-2. Depends on BC-1 (merges first; `P/tool.ts` and `P/index.ts` may conflict, resolved by merging build in a fix round).

## Scope
Three jobs:
1. One generic argv exec on the sandbox slot, so later packages (BC-3 windows, clipboard, launch; BC-4 a11y) never build shell strings from model text.
2. Hard refusals in the `computer` tool: typing into a password field, and a login click under Skip.
3. Close two small gaps around them: the Bot shell guard list, and Stop not reaching `display.input`.

Core file touched: `S/slots.ts`, plumbing types only. Nothing in `loop.ts`, `snapshot.ts`, `prompt.ts`, `http.ts`, `db.ts`; `HARDENING_FLAGS` unchanged.

## Findings (BC-2-1 .. BC-2-7, the design's Findings bullets in order)

| id | status | where | fix plan |
|---|---|---|---|
| BC-2-1 | confirmed. The only exec a plugin can use takes a shell string, and `as` can only be `'screen'` | `S/slots.ts:55` (`exec(agentId, command: string, ...)`), `S/slots.ts:26` (`as?: 'screen'`); `P/docker.ts:445-451` runs `timeout -k 5 <sec> bash -lc <command>` | Add optional `Sandbox.execArgv?(agentId, argv: string[], o?: { as?: 'screen' \| 'bot'; input?: string; timeoutSec?: number; signal?: AbortSignal; detach?: boolean })`. No `root` value anywhere (D2). Validate argv: non-empty array of strings, no NUL, element 0 is the program. Implement in `P/docker.ts` next to `exec`: `exec [-i] [-d] -u <user> <box> env DISPLAY=:1 timeout -k 5 <sec> <argv...>` through `execRun` and `who()`; clamp timeout to 1..600 s; `who()` gets the `'bot'` value (maps to `box`; `'screen'` stays `chrome`). `detach` uses `exec -d`; if the Apple backend rejects it, return a plain error (UNVERIFIED there, noted in the PR). Add the same method to `P/sandbox.ts` fakes and `S/testutil.ts` `FakeBox` (records argv arrays in a new `argvCommands`) |
| BC-2-2 | confirmed. Argv exec exists inside the plugin for file ops and the display | `P/docker.ts:466` (`['exec','-i', ...who(agentId), name, 'timeout','-k','5', sec, ...args]`), `P/docker-display.ts:136` (`['exec', name, ...ENV, 'xdotool', ...args]`) | Nothing to change; `execArgv` reuses the same pattern. Informs the design only |
| BC-2-3 | confirmed. The Bot can type into a password field | `P/tool.ts:141` (`held()` checks `probes.password` only when `control.active(id)`), `P/tool.ts:262` and `:253` (`control.active` guards on `type` and `type_element`); `P/control.ts:85-88` (`blocksBot` already stops every Bot action while the owner is active, so the check can never fire for the Bot). `prepare` (`P/tool.ts:167-183`) only classifies clicks and Enter/Space; a click into a password input is already `login` (`P/password.ts:12,66`), but Tab, autofocus and `key` after focus are not covered | In `P/password.ts` add `passwordGuard(ctx, id): Promise<'password' \| 'clear' \| 'unknown'>`: `unknown` when a live Chromium could not answer, `clear` when no browser is up. In `P/tool.ts` `run()`, before `type`, `type_element` (after its click, since the click is what focuses the field), `key` with printable text, and `ctrl+v` or `ctrl+shift+v`, call `probes.passwordGuard` and return a plain refusal text: "A password field is focused. Ask the owner to type it: use request_handoff." `unknown` is treated as `password` for typing. `Tab`, `shift+Tab`, `Escape` and the other keys that leave a field stay allowed. A refusal returned from `run()`, never a card (Skip waives cards). Keep the existing owner-holds-the-screen check as it is |
| BC-2-4 | confirmed. `passwordFocused` fails open | `P/password.ts:119-124` (`catch { return false }`; also `withCdp` returns undefined when no browser is up) | `passwordGuard` replaces the use in typing; it distinguishes "no browser" (clear) from "browser up but could not answer" (unknown, fails closed). `passwordFocused` stays for `held()`'s message |
| BC-2-5 | confirmed. A login click is auto-approved under Skip | `P/tool.ts:183` (`destructive` includes `login`); `S/approvals.ts:412-419` (Skip waives destructive, floors only vault, send, payment); `S/feel.ts:519-520` (`_sensitive` floors: `payment`, `send`, `override`; not `login`) | D1 decided yes. In `P/tool.ts` add a local `autoApproved(c)`: `ctx.agents.get(id)?.skipPermissions` or any `ctx.plugins.list()` entry whose `sessionSkip?.(ctx, c.t)` is true (same expression as `S/loop.ts:51`, kept local to the plugin; `skipSource` is constant true on build, so it is not repeated). When `autoApproved` and the prepared `_sensitive` is `login`, `run()` returns a refusal pointing at `request_handoff`. Payment and send are untouched (they still hit the kernel floors). `computer` tool only; the browser tool's own policy is not changed |
| BC-2-6 | confirmed. The shell guard lists only xdotool-class programs | `P/tools.ts:33` (`DRIVES_SCREEN`) | Extend with `xclip\|xsel\|wmctrl\|xprop\|xwininfo\|gtk-launch\|Atspi\|pyatspi\|gi\.repository\|box-a11y\|box-ax`. The existing "ponytail" comment on substring heuristics stays true |
| BC-2-7 | confirmed (the missing signal; the run-time effect of Stop is UNVERIFIED, as the design says) | `P/docker-display.ts:133-138` (`input(id, a)` takes no signal); `S/slots.ts` `SandboxDisplay.input` | Add optional `o?: { signal?: AbortSignal }` to `SandboxDisplay.input` and pass it through `run`'s existing abort option; in `P/tool.ts` pass `c.signal` to every `d.input` call. Absent signal behaves as today |

Already fixed: none. Refuted: none.

## Decisions made here
- D1 (login under Skip): yes, as the owner decided. The refusal text names `request_handoff`.
- D2 (no root): the slot has no `root` value; `as` is `'screen' | 'bot'` only. A review blocker.
- Password refusal is checked in `run()`, after the approval, so it holds under every permission mode. The `type_element` case judges after its click lands, because the click is what focuses the field (a login-labelled click is also refused under Skip by BC-2-5).
- Ctrl+V is treated as typing (it pastes into the field). A paste into a non-password field is unaffected.
- A refusal text, not an exception, so the model reads it and switches to `request_handoff`.

## Tests planned (each fails on origin/build)
- `P/docker.test.ts` (fake `run`): `execArgv` builds an argv array with no `bash -lc`; a string with spaces, quotes and `$(...)` stays one element; `input` goes to stdin (`-i`), never argv; timeout clamp (0 becomes 1, 9999 becomes 600); `detach` adds `-d`; a non-isolated box has no `-u`; `as: 'bot'` gives `-u box`, `as: 'screen'` gives `-u chrome`; an empty argv, a non-string element and a NUL are rejected; no `root` anywhere (type check plus a source grep test for `'root'` in the new method).
- `P/computer-tool.test.ts` (fake sandbox, `probes.passwordGuard` stubbed): `type`, `type_element`, `key a`, `key ctrl+v` refused with `control.active` false when the guard says `password`; refused when `unknown`; `key Tab`, `shift+Tab`, `Escape` allowed; typing allowed when `clear`; refusal text names `request_handoff`; `display.input` never called on a refusal.
- Same file: `skipPermissions` true plus a prepared `_sensitive: 'login'` refuses with `request_handoff` and no click; Skip off gives the normal card path (run executes); payment and send under Skip are unchanged; a fake plugin with `sessionSkip` true also refuses; a login click still runs after an owner approval when Skip is off.
- `P/tools` style test: `DRIVES_SCREEN` matches `xclip -o`, `wmctrl -l`, `python3 -c "import pyatspi"`, and not `ls` or `cat notes.txt`. The corpora live in test files; they go straight into the regex, never a shell.
- `P/docker-display.test.ts`: `input` with an already-aborted signal does not start the exec, and an abort mid-run kills it; without a signal nothing changes.
- Loop-level `FakeClaude` run (`BOATHOUSE_FAKE_PROVIDER` script): a Bot with `skipPermissions` and a scripted login click gets the refusal and no click reaches `display.input`.
- Gated (`BOATHOUSE_DOCKER_TESTS`, pattern `P/isolation.docker.test.ts`): `execArgv` runs `echo` with a hostile argument as one argument; `id -u` as `bot` is the `box` uid; `detach` returns at once. Not run in CI.
- Playwright: `packages/desktop/e2e/pr/bc-2-argv-refusals.spec.ts` per the repo's per-PR rule (a fake-provider Bot, login click under Skip shows the refusal text in the chat). Uses ports 48000-48989 and a temp data root.
- Checks before finish: `pnpm -C packages/server typecheck`, `pnpm test:scoped --no-e2e`. Touching `S/slots.ts` is a type-only change, so no full suite is needed, though the integration batch runs it.

Manual QA (gated, not run here): focus a real password input by Tab on a local test page and confirm the Bot cannot type or paste into it; on the Apple backend confirm `detach`.

## Risks
- `S/slots.ts` is shared; the method is optional (`execArgv?`), so other `Sandbox` implementers (Mac, local-exec) compile unchanged. Callers must check it exists.
- BC-1 conflict: `P/tool.ts` and `P/index.ts` lines near 29 and 33; merge build in a fix round.
- Fail closed on `unknown` means a flaky CDP blocks all typing while a browser is up. Accepted: the Bot can still use `box_shell` for non-GUI work, and a handoff is available. The text says what to do.
- `DRIVES_SCREEN` widening also gates the Bot's own legitimate `xclip` or `gi.repository` use after untrusted content (a card, not a ban).
- `no-new-privileges` is absent on the Apple backend (`P/backend.ts:75`): the PR makes no claim that depends on it.
- A page that hides a password field in an iframe or shadow DOM the probe cannot see: the probe already walks shadow roots; iframes stay a known limit (the click on them is already `send`).

## Blocking in review
- Any `bash`, `sh -c` or string concatenation built from tool input in the new exec path.
- `root` or `as: 'root'` anywhere in the slot.
- The password refusal as a card, or failing open while Chromium is live.
- Any edit to `loop.ts`, `snapshot.ts`, `prompt.ts`, `http.ts`, `db.ts`, or `HARDENING_FLAGS`.
- A PR claim that depends on `no-new-privileges` on the Apple backend.
- A provider or model-name test in `plugins/computer/`.

## Owner calls
None open. D1 and D2 are decided (DECISIONS.md, "Bot computers and models"; PACKAGES-R1.md).

## Notes for the build step
- `pnpm install --frozen-lockfile` was started through heavy.sh in the worktree (log `/private/tmp/claude-501/bc2-install.log`); check it finished before running tests.
- Commit messages end with the Co-Authored-By line from pkg-common.md; PR body goes to `audit-1219/prs/BC-2.md`.

## Round 1 (build, no review)

Started from a clean worktree at origin/build f1961cda9 (0 behind; BC-1 was not in build yet, so no conflict to merge).

### What changed (files under `packages/server/src/`)
- `slots.ts`: `ExecArgvOpts` (`as: 'screen' | 'bot'`, `input`, `timeoutSec`, `signal`, `detach`; no root), optional `Sandbox.execArgv?`, `SandboxDisplay.input(agentId, a, o?: { signal })`. Types only. (BC-2-1, BC-2-7)
- `plugins/computer/docker.ts`: `execArgv` next to `exec`: validates argv (non-empty array of strings, non-empty program, no NUL), `docker exec [-d] [-i] [-u box|chrome] <box> env DISPLAY=:1 timeout -k 5 <1..600> <argv...>`; `who()` takes `'bot'`; a failed detached start throws a plain error. (BC-2-1)
- `plugins/computer/docker-display.ts`: `input` takes the signal, checks it before and after waking the box and passes it to `run`. (BC-2-7)
- `plugins/computer/password.ts`: `passwordGuard` ('password' | 'clear' | 'unknown'; no browser is clear, a live browser that cannot answer is unknown, shadow roots are walked). `passwordFocused` unchanged. (BC-2-3, BC-2-4)
- `plugins/computer/tool.ts`: `probes.passwordGuard`; `run()` refuses `type`, `type_element` (after its click), printable `key` and ctrl+v / ctrl+shift+v / shift+Insert unless the guard says `clear`, with "Ask the owner to type it: use request_handoff." `keyTypesText` decides what counts as text (Tab, Escape, arrows, Return, other ctrl shortcuts stay allowed). `autoApproved(c)` (agent `skipPermissions` or any plugin `sessionSkip`) plus a prepared `_sensitive: 'login'` gives a refusal naming `request_handoff` before anything touches the screen. Every `d.input` gets `c.signal`. (BC-2-3, BC-2-5, BC-2-7)
- `plugins/computer/tools.ts`: `DRIVES_SCREEN` exported and extended with xclip, xsel, wmctrl, xprop, xwininfo, gtk-launch, Atspi, pyatspi, gi.repository, box-a11y, box-ax. (BC-2-6)
- `testutil.ts`: `FakeBox.execArgv` and `argvCommands`.
- Nothing in loop.ts, snapshot.ts, prompt.ts, http.ts, db.ts; `HARDENING_FLAGS` unchanged. BC-2-2 needed no change.

### Tests
- `plugins/computer/exec-argv.test.ts` (new, 9 tests): argv elements stay separate with no shell, stdin for input, timeout clamp, detach and its failure, `-u` per `as` and none when not isolated, rejected argv, no `'root'` in the slot or method source, display `input` signal (already aborted, passed through, aborted while the box wakes), `DRIVES_SCREEN` corpus.
- `plugins/computer/refusals.test.ts` (new, 9 tests): password refusal for type, type_element (click lands, typing does not), key, ctrl+v, ctrl+shift+v under `password` and `unknown`; Tab, shift+Tab, Escape, Up allowed; `clear` allows typing; `keyTypesText` table; Stop's signal reaches `display.input`; login under Skip refused with no click, payment and send not refused by this check; login without Skip runs; login under a plugin `sessionSkip` refused; loop-level FakeClaude run with Skip and a scripted login click: refusal in the transcript, no click on the screen.
- Proof they fail without the fix: the six source files restored to f1961cda9 and both test files run; see the result below in "Proof".
- Not run, gated: Docker tests from the plan (`BOATHOUSE_DOCKER_TESTS`) were not written; the Docker-only behaviour (`detach` on the Apple backend, real uid) is UNVERIFIED here.

### Left out, and why
- The Playwright spec `e2e/pr/bc-2-argv-refusals.spec.ts`: the e2e server has no display sandbox or browser, so a scripted login click cannot reach the `computer` tool there. The loop-level FakeClaude test above covers the same path end to end in the unit suite.
- A test that makes `passwordGuard` return `unknown` from a real CDP failure: the browser lookup is not injectable; the `unknown` branch is covered through the `probes.passwordGuard` stub, and the fail-closed code is a plain catch.
- `P/sandbox.ts` has no fakes, so only `FakeBox` got the method.

### Decisions
- The refusal comes from `run()`, after approval, so it holds in every permission mode. The login refusal sits first in `run()` so a refused click never reaches `d.ensure`.
- Commit trailer follows build's history (Sonnet 5.5), not the Opus line in pkg-common.md.
- Proof: with the six source files at f1961cda9, `exec-argv.test.ts` and `refusals.test.ts` both fail as whole files (the new exports `DRIVES_SCREEN` and `passwordGuard` do not exist there, so the imports fail); restored with `git checkout HEAD -- packages/server/src`, tree clean. With the fix both pass (9 and 9). A per-test proof was not done: the files could not load on the parent at all.
- Verification: `pnpm --filter @boathouse/server typecheck` clean. `pnpm test:scoped --no-e2e`: 78 tests, 70 pass, 3 fail, all three in `slots.test.ts` (tests 64, 65, 72: a `workflows` plugin appears in provider lists); the same 3 fail with the six source files at f1961cda9, so they are pre-existing on build, not caused by BC-2.- `slots.test.ts` has 3 failures on this base unrelated to the change (the `workflows` plugin appears in provider lists); see Proof.

## Round 2 (fix, review BC-2-1)

### Fixed
- Blocking 1, `passwordGuard` failed open: `password.ts` now returns `unknown` when `browserFor().cdp()` throws (a live browser that could not answer); only a null result is `clear`. Test: `refusals.test.ts` "Chromium is up but the pipe rejects" uses a sandbox with `isolated` true, exec exit 0 and a rejecting `pipe`; the real guard returns `unknown` and `type` is refused with no `display.input`.
- Blocking 2, `keyTypesText` missed named keysyms: inverted in `tool.ts`. Per chord, only a known non-text key (Tab, ISO_Left_Tab, Escape, Return, KP_Enter, BackSpace, Delete, Insert, Home, End, Page_*, Prior/Next, arrows and KP arrows, F1-F99, Menu, lock keys, bare modifiers) is allowed; any other keysym is text (exclam, minus, period, at, underscore, comma, slash, eacute, KP_Add, KP_Decimal, plus, a bare "+"). XF86Paste and shift+Insert and ctrl+v are text. Other ctrl/alt/super shortcuts stay allowed. A multi-chord string is text if any chord is. Test: "named printable keysyms count as text" plus an allowed list (F5, shift+F10, Page_Down, Delete, ctrl+Tab, KP_Enter).
- Minor: `DRIVES_SCREEN` gains ydotool, xdg-open, dbus-send (corpus test extended). Case-sensitivity left as is (heuristic by design).

### Proof
Commit first, then the fixed source files (`password.ts`, `tool.ts`, `tools.ts`) restored to the parent; the new tests fail there (see below), restored after.

### Left out
- Playwright spec (no display sandbox in the e2e server), unchanged from round 1.

### Decisions
- Unrecognised keysym counts as text (fail closed), so a rare non-text key outside the allowlist is refused only while a password field is focused or the guard is unknown.
