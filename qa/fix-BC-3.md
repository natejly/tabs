# BC-3: Input, windows and clipboard, plus image :3

Spec only. No product code changed. Checked against the worktree head: feat/bc-2-argv-refusals (b1fe6af11, BC-2 round 2) with origin/feat/bc-1-vision-screen merged in (clean merge, no conflict). Paths: `P/` = `packages/server/src/plugins/computer/`, `S/` = `packages/server/src/`, `D/` = `packages/server/docker/box-display/`.

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/bc-3`, branch `feat/bc-3-input-windows`. Design: `audit-1219/design/bot-full-control.md`, section BC-3. Depends on BC-2 (argv exec, `passwordGuard`) and BC-1 (vision gate). Lands before BC-4 (shared `Dockerfile`, tag, `P/tool.ts`, `P/image-pin.test.ts`), BC-5 and BC-6 (shared `P/tool.ts`, `P/index.ts`).

## Scope
1. More input: key hold and down/up, button down/up, drag with a path or another button, modifiers on click and scroll, an integer `scroll_amount`.
2. Region zoom at native resolution, and a small-frame request (`max_width`) from the tool.
3. A new tool `computer_window` (list, focus, close, move, resize, maximize, minimize, launch), argv only, as `box`.
4. A clipboard tool path (`clipboard_read`, `clipboard_write`) through `xclip`, argv only.
5. Image `boathouse-box-display:3` with the common tools (no GUI LibreOffice, D3; no root, D2).

Core file touched: `S/slots.ts`, types only (the `DisplayAction` union). Nothing in `loop.ts`, `snapshot.ts`, `prompt.ts`, `http.ts`, `db.ts`; `HARDENING_FLAGS` unchanged.

## Findings (BC-3-1 .. BC-3-8, the design's Findings bullets in order)

| id | status | where | fix plan |
|---|---|---|---|
| BC-3-1 | confirmed (a note, not a defect): `middle_click`, `triple_click`, `mouse_move`, `cursor_position` exist | `P/tool.ts:60` (`ACTIONS`), `P/tool.ts:84-88` (`toDisplayAction`); `S/slots.ts:31-36` | None. `cursor_position` has no display action (read-only, handled in `run`). The new actions extend this list |
| BC-3-2 | confirmed. No key hold, no key down/up, no separate button down/up, drag is left-button and two points only, click and scroll take no modifier | `S/slots.ts:31-36` (`DisplayAction` has `click`, `move`/`drag`, `type`, `key`, `scroll`); `P/docker-display.ts:27-46` (`xdotoolArgs`: `drag` is `mousedown 1 ... mouseup 1`, `click` and `scroll` have no modifier). `--clearmodifiers` sits on `type` and `key` (`:41`, `:44`), not on `click` or `scroll`, so a modifier held by a prior `keydown` does reach a click; the gap is only that no action can hold one | Extend `DisplayAction` with `keydown`, `keyup`, `hold` (key, seconds 0.1 to 10), `mousedown`, `mouseup` (button), `zoom` (region), `modifiers?: string[]` on `click` and `scroll`, `button?` and `path?` (max 20 points) on `drag`. `xdotoolArgs` cases, all validated by `int()` and the existing `KEYS` regex `^[A-Za-z0-9_+\- ]{1,100}$` before any exec. `hold` is one call `keydown K sleep S keyup K`; if the first exec fails, a second `keyup K` exec runs so no key stays down. Modifiers are `keydown` before and `keyup` after in the same call (one exec, so a failure cannot leave one held; same `keyup` retry). Modifier names checked against a fixed list (`ctrl`, `shift`, `alt`, `super`) |
| BC-3-3 | confirmed. Region zoom is missing and the tool cannot ask for a small frame | `P/docker-display.ts:125-132` (`screenshot` always resizes the whole `scrot` frame; `maxWidth` is accepted 16..1280 there); `P/tool.ts:123-129` (`shot()` always passes `maxWidth: SCREEN.width`) | `DisplayAction.zoom {x, y, width, height, maxWidth?}` is not an input (it returns an image), so it goes through a new optional `SandboxDisplay.zoom?(agentId, region, o?: { maxWidth?: number; signal?: AbortSignal })` returning the same `{ jpegBase64, width, height }`. Implementation: `scrot` then `convert -crop "${3}x${4}+${1}+${2}" +repage -resize "${5}x>"`, with the five integers as positional parameters of the existing `sh -c` (as width is today at `:128`), never interpolated. Region checked inside the screen, width and height at least 16. Tool: `zoom` action with `region: [x, y, w, h]` and `max_width` (16..1280, default 1280); `zoom` joins `SILENT`; the result attaches an image the same way `screenshot` does. `max_width` also applies to `screenshot` |
| BC-3-4 | confirmed. `scroll_amount` is a free number | `P/tool.ts:189` (`scroll_amount: { type: 'number' }`), `P/tool.ts:97` (`optNum`), `P/docker-display.ts:46` (`int(a.amount, 1, 50)` rejects 2.5 at run time) | Schema becomes `type: 'integer'`, `minimum: 1`, `maximum: 50`. `toDisplayAction` rejects a non-integer with a clear message instead of a late `int()` error |
| BC-3-5 | confirmed. Window control is shell `xdotool` only (taint-gated) or the dock; `look()` reads the active window | `P/tools.ts:33` (`DRIVES_SCREEN` already lists `wmctrl`, `xclip`, `gtk-launch` after BC-2, so a shell route stays gated); `P/tool.ts:144` (`look()` runs `xdotool getactivewindow ...` through `sb.exec`, a fixed string) | New `P/windows.ts` with tool `computer_window`, per the design: `list` (silent; `wmctrl -lGp` through `execArgv` as `box`, parsed server-side, last result cached per agent), `focus` and `close` (id must match `^0x[0-9a-f]{1,8}$` and be in the cached list; `wmctrl -i -a\|-c <id>`), `move`, `resize`, `maximize`, `minimize` (id checked the same way; integer geometry; `wmctrl -i -r <id> -e 0,x,y,w,h` and `-b add,maximized_vert,maximized_horz` / `add,hidden`), `launch` (`app` matches `^[a-z0-9._-]{1,60}$` and must be in the box's `.desktop` set, listed by `ls` argv; `gtk-launch <id>` detached as `box`). No title, app name or free text ever reaches argv. Surface `computer`; `close` is destructive and its card shows the window title (read from the cached list, never from model text). Always `as: 'bot'`, never `chrome`. Cap and audit: acting actions count against the same per-turn cap as `computer` (shared counter, `P/tool.ts:66`). `blocksBot` stops every acting window action, as for `computer` |
| BC-3-6 | confirmed. There is no clipboard tool, and `xclip` and `wmctrl` are not in the image | `D/Dockerfile:10-27` (no `xclip`, `wmctrl`, `x11-utils`); `P/rfb-filter.ts:3,53` (owner ClientCutText dropped unless `allowInput()`); `D/box-display:10` (`Xvfb ... -ac`, no auth, so the clipboard is shared by `box` and `chrome`) | Tool actions `clipboard_read` and `clipboard_write` in `computer` (`P/tool.ts`), through `execArgv` as `box`: `xclip -selection clipboard -o` and `-i` (text on stdin, never argv), cap 100000 characters (write over the cap is refused, read is cut with a marker), read output through `redactSecrets` (as `P/pagemap.ts:1,224`); the tool is already in `untrusted` (`P/index.ts:88`) so a read taints. Tool text says the box clipboard is shared with the browser. `clipboard_write` text is `auditRedact`ed like `text`. `clipboard_write` runs the BC-2 `passwordGuard` first: refused on `password` or `unknown`, with the `request_handoff` text, because the paste that follows is the leak. `ctrl+v` already counts as typing in `keyTypesText`. UNVERIFIED: `xclip -i` forks to keep the selection and may hang `docker exec` (the design flags it); the gated Docker test decides, and the plan is `execArgv` with `detach: false` and `xclip -loops 0` only if it proves needed, else `timeout` kills it and the selection is lost, so the fallback is `-i` with `setsid`-free input plus a read-back in the same exec |
| BC-3-7 | confirmed. `type` is capped at 2000 characters at 12 ms each | `P/docker-display.ts:13,40-41` (`MAX_TYPE_CHARS = 2000`, `--delay 12`) | No cap change. `clipboard_write` then `ctrl+v` is the way to enter long text; the tool description says so. (BC-2's password refusal already covers the paste.) |
| BC-3-8 | partly already fixed. The model is told that owner attachments are in `~/files/.attachments/<id>/` | `P/index.ts:185` (`guide` already says "Attachments the owner sent are copied to ~/files/.attachments/<id>/ in your computer", added in 6912583c2); `S/plugins/files/attach.ts:35-43` | Nothing to add to the `guide`; one test pins the sentence so it cannot be dropped. The rest of the design's `P/index.ts` work still applies: register `computer_window` beside `computer`. `forProvider` (`P/index.ts:84`) replaces the whole tool list for a model without vision, so `computer_window` goes in the vision branch only (BC-5 changes the gate later), and `untrusted` (`:88`) gains `computer_window` |

Image `:3` (the design's "Required change", not a finding): the tag is `:2` in `P/docker.ts:158` (`DISPLAY_BOX_IMAGE`), `D/Dockerfile:1`, `packages/server/package.json:17` (`box:build`), `P/isolation.docker.test.ts:11-12`, `P/apple-container.test.ts:34,38,49,58,79`, `plugins/chromeimport/chromeimport.docker.test.ts:11,13`, `packages/desktop/e2e/chromeimport.spec.ts:15`, `docs/apple-container-eval.md:23,28,35`, `docs/superpowers/specs/2026-10-21-agent-desktops-design.md:9`. All move to `:3`. `LEGACY_DISPLAY_BOX_IMAGE` (`grokbot-box-display:2`, `P/docker.ts:159`) is a different name for an older image and stays.

Already fixed: BC-3-8 in part (the attachments sentence). Refuted: none.

## Decisions made here
- D2 (no root): `computer_window` and clipboard run as `as: 'bot'` only; the slot has no `root` value. The image adds packages only: no `sudo`, no setuid helper, no capability, no port, no `EXPOSE`, base digest unchanged.
- D3 (no GUI LibreOffice): not in the package list. The existing `-nogui` components stay.
- Image packages: `xclip wmctrl x11-utils libgtk-3-bin mousepad jq ripgrep less unzip zip zathura feh`. `x11-utils` gives `xwininfo` and `xprop`; `libgtk-3-bin` gives `gtk-launch`. `zathura` (PDF) and `feh` (images) are the lighter viewers. Not version-pinned (existing policy in `image-pin.test.ts`). A `.desktop` entry exists for `mousepad`, `zathura` and `feh` from their packages, so `launch` has something to find.
- New tool is a separate `computer_window` (not new `computer` actions) so the main schema stays small for weak models, as the design says.
- `zoom` is a `SandboxDisplay.zoom?` method, not a `DisplayAction`, because it returns an image; the design's wording ("extend DisplayAction with ... zoom") is adjusted for that. Optional method, so other `Sandbox` implementers compile unchanged.
- A refusal is returned text, never a card, for the password cases (as BC-2 decided); window `close` is a card.
- `hold` seconds: 0.1 to 10 (as the design), key from the `KEYS` regex, one key per `hold`.
- `path` drag: at most 20 points, each inside the screen, run as one exec (`mousedown`, `mousemove`s, `mouseup`) with a `mouseup` retry on failure so no button stays down.

## Tests planned (each fails on the base head)
- `P/docker-display.test.ts`: `xdotoolArgs` for `keydown`, `keyup`, `hold`, `mousedown`, `mouseup`, click and scroll with modifiers, drag with a path and a right button; bad key names, bad modifiers, regions outside the screen, 21-point paths and non-integer coordinates throw before any exec; `hold` runs a second `keyup` after a failed first exec; modifiers wrap the click in one call; `zoom` passes the five integers as positional parameters of `sh -c` (no value inside the script string); `screenshot` with `maxWidth` 640 gives a 640-wide frame.
- `P/computer-tool.test.ts`: each new action reaches `display.input` or `display.zoom` with the right `DisplayAction`; `zoom` is silent (no card, not counted) and attaches an image; a non-integer `scroll_amount` is rejected by the schema and by `toDisplayAction`; new acting actions count to the cap and are audited; `auditRedact` hides `text` and clipboard text; the BC-2 password guard refuses `hold_key` and `key_down` with a printable key, `clipboard_write`, and `ctrl+v`, and allows `hold_key` of `shift`; `clipboard_read` is redacted (a fake token comes back masked) and capped at 100000 characters; `clipboard_write` over the cap is refused; text only on stdin, never argv; `blocksBot` stops each new action; `display.input` is never called on a refusal.
- `P/windows.test.ts` (fake `execArgv`): `list` parses `wmctrl -lGp` output including titles with spaces; `focus` of an id not in the last `list` is refused; a title such as `x; rm -rf ~` never appears in any argv (the corpus is a data string in the test, passed to the parser, never to a shell); `launch` of an unknown app is refused and a malformed app id is refused before `ls`; `close` always asks (card, shows the cached title); all calls use `as: 'bot'`; `move` and `resize` reject non-integers.
- Capability test: the tool list for `openai:gpt-6.1-terra` and `local:llava-1.6` contains `computer_window`; `local:llama-3-8b` does not (until BC-5). The test uses the capability fixtures, no provider-name test in `plugins/computer/` source.
- `P/image-pin.test.ts`: new packages present, no `sudo`, no `EXPOSE`, no pinned versions, no `libreoffice-` beyond the existing `-nogui` three, tag `:3` in `docker.ts`, `package.json`, the Dockerfile comment and every file listed above (a small source grep test), base `FROM` digest unchanged.
- `P/index` test: the attachments sentence is in the `guide`; `computer_window` is in `untrusted` and in the vision tool list only.
- Gated Docker (`BOATHOUSE_DOCKER_TESTS`, `P/isolation.docker.test.ts` pattern, not run in CI): a GUI app (`mousepad`) opens as `box` and shows in `wmctrl -l`; `xclip` write then read round trip (the fork-under-`exec` hang is UNVERIFIED, this test decides); `hold`, `mousedown`, `zoom` work on the real screen; `box` still cannot read `/home/chrome`; `docker inspect` still shows `no-new-privileges` and the two dropped caps; `which sudo` finds nothing and no setuid file was added by the new packages (a `find -perm -4000` diff against the `:2` list).
- Playwright: `packages/desktop/e2e/pr/bc-3-input-windows.spec.ts` per the repo's per-PR rule: a fake-provider Bot calls `computer_window list` and `computer zoom` and the chat shows the results. Ports 48000-48989, temp data root, `BOATHOUSE_FAKE_PROVIDER=1`.
- Checks before finish: `pnpm -C packages/server typecheck`, `pnpm test:scoped --no-e2e`. `S/slots.ts` is a type-only change, so no full suite is needed (the integration batch runs it).

Manual QA (gated, not run here): with a vision model, copy text in pcmanfm and paste into mousepad; hold Shift while clicking a file list to select a range; zoom on a small dialog and read its text.

## Risks
- `S/slots.ts` is shared: the new `DisplayAction` members and `zoom?` are additive and optional; other `Sandbox` and `SandboxDisplay` implementers (Mac, local-exec, fakes in `S/testutil.ts`) must still typecheck. Any exhaustive `switch` on `DisplayAction` elsewhere gets a compile error to fix. Check with the typecheck.
- `execArgv` is optional on `Sandbox` (BC-2). `computer_window` and clipboard return a plain "not available on this computer" text when it is missing (Apple backend `detach` is UNVERIFIED, noted in BC-2).
- Image size: about +100 MB for the added packages; the `:3` image must be rebuilt by the owner (`pnpm box:build`). Until then a box on `:2` has no `xclip` or `wmctrl`; the tools return the program's "not found" as plain text, and the tool text says the image may need a rebuild. Existing `:2` boxes keep working (the tag bump makes `ensure` look for `:3`; the fallback behaviour for a missing `:3` is the existing "unavailable" path, unchanged).
- The shared clipboard: Chromium copies (possibly passwords copied by the owner during a handoff) are readable by `clipboard_read`. Output is redacted and the read taints the turn; accepted, and the tool text says so. A copy from a password field is blocked by Chromium, not by us.
- BC-4 conflicts: `D/Dockerfile`, the tag, `P/tool.ts`, `P/image-pin.test.ts`. BC-4 branches from this package, so the order handles it.
- `wmctrl` needs a window manager with EWMH; openbox has it. Windows of `chrome`-owned Chromium appear in `list` and can be moved or closed through `wmctrl` (it talks to the X server, which has no auth). `close` of the browser window is a card; this is the same reach `xdotool` gives the owner's own dock, and does not read browser data.
- A hostile page can set a window title; titles are shown in cards and returned as untrusted text, never put in argv.

## Blocking in review
- Window titles, app names or clipboard text in an argv or shell string; window ids not checked against the last `list`.
- A new image package that adds `sudo`, a setuid helper, a listening service or a port.
- Tag not bumped everywhere listed above, or the base `FROM` digest changed or removed.
- `clipboard_read` without `redactSecrets` and the cap; `clipboard_write` not behind the password guard.
- `root` or `as: 'root'` anywhere.
- Feature code outside `plugins/computer/` (and the type-only `S/slots.ts` edit); any edit to `loop.ts`, `snapshot.ts`, `prompt.ts`, `http.ts`, `db.ts`, or `HARDENING_FLAGS`.
- A provider or model-name test in `plugins/computer/`.

## Owner calls
None open. D2 and D3 are decided (DECISIONS.md "Bot computers and models"; PACKAGES-R1.md). The owner must rebuild the image (`pnpm box:build`) after merge; that is a routine step, not a call.

## Notes for the build step
- `pnpm install --frozen-lockfile` was started through heavy.sh in the worktree (log `/private/tmp/claude-501/bc3-install.log`); check it finished before running tests.
- The worktree holds a merge commit of `origin/feat/bc-1-vision-screen` into the BC-2 branch; if either moves, merge it again (never rebase), and merge origin/build once those merge.
- Commit messages end with the Co-Authored-By line from pkg-common.md; PR body goes to `audit-1219/prs/BC-3.md`.

## Round 1 (build of the spec; no review)

Start point: clean worktree on feat/bc-3-input-windows (8cae5fb04: BC-2 round 2 plus BC-1 merged). `origin/build` was not merged: BC-1 and BC-2 are not in build yet, so the stack rule says merge build after they merge. The worktree had no node_modules; installed through heavy.sh.

### What changed (P/ = packages/server/src/plugins/computer/)
- `S/slots.ts` (types only): `DisplayAction` gains `keydown`, `keyup`, `hold`, `mousedown`, `mouseup`, `modifiers?` on click and scroll, `button?` and `path?` on drag; `SandboxDisplay.zoom?` (optional method, so other implementers compile unchanged).
- `P/docker-display.ts`: new `xdotoolArgs` cases (all validated by `int()`, `KEYS`-style single-key regex, a fixed modifier list, path max 20 points); `releaseArgs` plus a second exec after a failed or stopped `hold`, modified click or scroll, or drag so no key or button stays down; `zoom` (scrot, `convert -crop`, `-resize "${5}x>"`, the five integers as positional parameters of `sh -c`, region checked inside the screen, width and height at least 16, never scaled up).
- `P/tool.ts`: actions `zoom`, `mouse_down`, `mouse_up`, `key_down`, `key_up`, `hold_key`, `clipboard_read`, `clipboard_write`; schema `modifiers`, `button`, `path`, `region`, `max_width`; `scroll_amount` is `integer` 1 to 50 and `toDisplayAction` rejects a fraction with a clear message; `max_width` applies to `screenshot` and `zoom`; `zoom` and `clipboard_read` join `SILENT`; `takeAction` is the shared per-turn counter. Password guard: `hold_key` and `key_down` with a printable key, and `clipboard_write`, are refused on `password` or `unknown` (same `request_handoff` text); `key_up`, `mouse_*` and `shift` are not. Clipboard goes through `execArgv` as `bot`: text only on stdin; write over 100000 characters refused; read goes through `redactSecrets` and is cut at 100000 (the cut also drops the word it lands in); the write is confirmed by a read-back.
- `P/windows.ts` (new): tool `computer_window` (`list`, `focus`, `close`, `move`, `resize`, `maximize`, `minimize`, `launch`), argv only, always `as: 'bot'`. `list` is `wmctrl -lGp` parsed server-side and cached per Bot; every other window action needs an id matching `^0x[0-9a-f]{1,8}$` that is in that cache; `launch` takes `^[a-z0-9._-]{1,60}$` that must be a `.desktop` file found by `ls` argv, then `gtk-launch` detached. `close` is destructive and its card shows the cached title (never model text). Acting actions share the per-turn cap with `computer` and are audited; `blocksBot` stops all.
- `P/index.ts`: `computer_window` registered beside `computer` (vision branch only, since `forProvider` replaces the list for non-vision models); added to `untrusted`.
- Image `:3`: Dockerfile adds `xclip wmctrl x11-utils libgtk-3-bin mousepad jq ripgrep less unzip zip zathura feh` in a separate RUN (no sudo, no setuid, no port, base digest unchanged); tag bumped in `docker.ts`, `package.json` box:build, the Dockerfile comment, the two docker tests, `apple-container.test.ts`, `chromeimport.docker.test.ts`, `chromeimport.spec.ts`, `docs/apple-container-eval.md`, the agent-desktops design doc. `LEGACY_DISPLAY_BOX_IMAGE` (`grokbot-box-display:2`) stays.
- BC-3-8: the attachments sentence is already in `guide`; one test pins it.

### Tests (all in P/ unless noted)
- `input-actions.test.ts` (new, 20 tests): argv for each action, bad input throws before exec, failed or stopped hold and modified click and drag release, zoom positional parameters and region checks, screenshot maxWidth 640, tool mapping, integer scroll, cap and audit, password guard, clipboard read redaction and cap, clipboard write stdin-only and read-back, `blocksBot`.
- `windows.test.ts` (new): parser, id checks, no title in argv (hostile title as a data string, parsed only), launch refusals, close card, shared cap, `blocksBot`, capability list for `openai:gpt-6.1-terra`, `local:llava-1.6` (has `computer_window`) and `local:llama-3-8b` (does not), `untrusted`, attachments sentence.
- `image-bc3.test.ts` (new): packages present, no sudo or setuid or EXPOSE or pins, no LibreOffice beyond the three `-nogui`, base digest, tag `:3` in every listed file.
- `packages/desktop/e2e/pr/bc-3-input-windows.spec.ts`: fake-provider Bot calls `computer_window list` and `computer zoom`; both run and answer in words (no Docker screen in the test), nothing asks. Passed on large-dark.
- Failing-without-the-fix proof is recorded under "Proof" below.

### Left out, and why
- Gated Docker tests (mousepad opens as box, xclip round trip, hold, mousedown and zoom on the real screen, no sudo or new setuid against the `:2` list) are described in the plan but not run: no Docker image build in this environment. The UNVERIFIED xclip fork-under-exec hang is handled by design (success is judged by a read-back), but a hang costs up to the 10 s timeout plus the exec backstop; the gated test decides whether `-loops` or a different invocation is needed.
- The `:3` image was not built here; the owner rebuilds with `pnpm box:build`. Until then the tools answer that the image may need a rebuild.
- `origin/build` not merged (see Start point).
- `present.test.ts` "box_shell and host_shell present the command verbatim plus cwd" fails on this branch (wording "a paired computer"); it is in a file this package did not touch and is not related.

### Decisions
- `zoom` is a `SandboxDisplay.zoom?` method, not a `DisplayAction` (it returns an image).
- `clipboard_read` is silent (read only, taints through `untrusted`); `clipboard_write` is an acting action behind the password guard.
- `key_down`, `key_up`, `hold_key` take the key in `text`, hold seconds in `duration`, so the schema grows by few fields.
- `max_width` is validated in the tool (16 to 1280, whole number) with a clear message.
- `launch` accepts an app id with or without `.desktop`.

## Round 2 (review BC-3-1)

### Fixed
- Blocking 1, password guard bypass by held Shift plus Insert: `P/tool.ts` now tracks keys held with `key_down` per Bot (`heldKeys`, cleared by `key_up`). `key`, `key_down` and `hold_key` are judged with `keyTypesText` on the held keys joined to the new key (`shift+Insert`, `ctrl+v`), so a chord that pastes or types is refused under a `password` or `unknown` guard with the `request_handoff` text. A key is recorded as held only after the input succeeded. Released keys count for nothing again.
- Test: `input-actions.test.ts` "password guard: a held shift or ctrl makes the next key a chord". It checks hold_key, key_down and key of Insert after `key_down shift`, `hold_key v` after `key_down ctrl`, that Insert alone is allowed after `key_up shift`, and that only the allowed inputs reached the display.

### Proof
Committed first, then the parent's `tool.ts` was checked out and the test run: it fails (hold_key Insert reaches the display). Restored with `git checkout HEAD -- tool.ts`; tree clean.

### Not done: blocking 2 (real xdotool and image run)
The Docker daemon is not running on this machine (`docker info`: cannot connect to /var/run/docker.sock), no xdotool is installed, and the `:3` image does not exist. The gated Docker tests and the argv-shape checks (chained `keydown ... click ... keyup`, `keydown k sleep S keyup k`, `xclip -i` under exec, mousepad and gtk-launch) could not be run by an agent. This stays a gate before merge: the owner runs `pnpm box:build`, then the gated Docker tests in this spec; a failure of the chained shapes means splitting into separate `xdotool` calls inside `xdotoolArgs`. Recorded as an owner step, not a product call.

### Minor items
Not done: turn-end release of held keys, the `listed` cache cleanup on Bot delete, and the SINGLE_KEY allowlist. All are harmless (fixed argv around the key; held keys now also tighten the guard). Left for BC-4 or a follow-up.

## Round 3 (review BC-3-2)

### Fixed
- Blocking 1, Shift_L / Shift_R / Control_L / Control_R bypass: `keyTypesText` (`P/tool.ts`) maps `shift_l`, `shift_r`, `control_l`, `control_r`, `control` to `shift` / `ctrl` before the paste rules, and `shift+KP_Insert` now counts as a paste. This also closes the same gap for a plain `key` call (BC-2 gap).
- Blocking 2, chained xdotool shapes: instead of relying on `keydown ... click ... keyup` and `keydown k sleep S keyup k` as one chained call (xdotool key commands may consume following words as key names), `docker-display.ts` gains `xdotoolSteps(a)`, which gives one xdotool call per key command: `hold` is `keydown k`, `sleep S`, `keyup k`; a modified click or scroll is `keydown mods`, the mouse commands, `keyup mods`. `input` runs the steps in order, stops at the first failing step, and still runs the release call on a failed or stopped action. `xdotoolSteps(a).flat()` equals `xdotoolArgs(a)`. Mouse commands (`mousemove`, `click`, `mousedown`, `mouseup`) have fixed argument counts and stay chained in one call.

### Tests (input-actions.test.ts)
- "password guard: left/right modifier keysyms are the same modifiers": `keyTypesText` table (Shift_L/Shift_R/Control_L/Control_R chords, KP_Insert) plus tool runs with `key_down Shift_L` / `Shift_R` / `Control_L` / `Control_R` then `hold_key Insert|KP_Insert|v`, all refused.
- "xdotoolSteps: key commands never share a call with other commands": step shapes, flat equality, and the real `input` call sequence for a hold.
- Updated two existing assertions for the split (failed hold: `keydown` then release `keyup`; success: 3 calls).

### Proof
Committed first (5c8d2f6cd). With the parent `tool.ts` checked out, the guard test fails (`Shift_L+Insert` not judged as text); with the parent `docker-display.ts` the test file does not even load (`xdotoolSteps` missing). Both restored with `git checkout HEAD --`; tree clean.

### Still not verified on a real box
The Docker daemon is still not running (`docker info` cannot connect), xdotool and xclip are not installed on this machine, and image `:3` is unbuilt, so a real argv run was not possible. The split removes the chaining risk for key commands by construction, but `xclip -i` not hanging `docker exec` (handled by the read-back design), `mousepad` and `gtk-launch` remain unverified until the owner runs `pnpm box:build` and the gated Docker tests. Owner step, not a product call.

### Minor items
Still left for BC-4 or a follow-up: turn-end release of held keys, `heldKeys` / `listed` cleanup on Bot delete, `SINGLE_KEY` accepting xdotool command words (now safe: each key command is its own call with a single argument, but `exec`/`sleep`/`click` as a key name would fail inside xdotool, harmless).

## Round 4 (review BC-3-3)

### Fixed
- Blocking 2, held-key tracking failed open: in `tool.ts` the keydown/keyup branch now adds a key to `heldKeys` BEFORE `d.input` and removes it only after a successful `keyup`. A `key_down` that rejects after xdotool ran (stop, timeout) still counts as held, so a later `hold_key Insert` is judged as shift+Insert and refused. Decision: fail closed (a key may be recorded held that never went down; the Bot can `key_up` it).
- Blocking 1, verification: typecheck and `pnpm test:scoped --no-e2e` re-run through heavy.sh to completion (see results below).

### Test
- input-actions.test.ts "password guard: a key_down that throws after the key went down still counts as held". Proof: committed (72ac9a477), parent `tool.ts` checked out: 23 pass, 1 fail; restored, tree clean.

### Left
Same as round 3 (minor items; real-box Docker checks are an owner step).

## Round 5 (review BC-3-main5)

### Done
- Blocking 1: merged origin/build 05f2bb194 (merge commit 0b5a43eaa, no conflicts). BC-3 files read after the merge; tool.ts, docker-display.ts, windows.ts and index.ts unchanged by build.
- Blocking 2: on the merged head, server typecheck exit 0; computer tests (input-actions, windows, computer-tool, image-bc3, docker-display, exec-argv) 89 pass (bc3r5-t.log). `pnpm test:scoped --no-e2e`: 112 tests, 3 fail, all three slots.test.ts tests on build's failure list (i25-m-server.names), so pre-existing. snapshot.golden "params and system blocks per model provider" FAILED on the merged head: computer_window adds a tool, so the execute description reads "69 more tools" instead of "68". Regenerated with UPDATE_GOLDEN=1; the diff is only those two numbers; the rerun passes. loop.test.ts alone: passes (55 tests with golden, 54 before the golden fix, only golden failing).
- Blocking 3: image :2 tests. clipboard_read and window list already had missing-program tests; added clipboard_write (input-actions.test.ts) and window focus, close, maximize, resize (windows.test.ts), all expecting the rebuild text and no false success. These pin existing behaviour, so no failing-before proof applies.
- Real-box checks and the four minor items: owner steps and BC-4 (listed in prs/BC-3.md).
