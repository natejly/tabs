# Full control of bot computers, with any model

Read-only research and design, 2026-12-20. Source: `wt.noindex/int-base-1220` (origin/build f1961cda9). Paths are relative to that checkout. `P/` = `packages/server/src/plugins/computer/`, `S/` = `packages/server/src/`. BC-1 (`audit-1219/qa/fix-BC-1.md`) is treated as landed: `forProvider` gets a `model` argument and the `computer` tool goes to any model with `capsOf(model).vision` (cursor and grok stay out by name). Inputs: `design/agnostic-1220/4-full-control.md`, `5-any-model-driving.md`, `K2-check.md` (every K2 correction is applied below), `2-providers.md`, `K1-check.md`, `bot-computers-today.md`, `computer-tool-providers.md`. I re-read the code behind each K2 correction before using it.

Common rules for every package below (not repeated in each one):
- Feature code lives in `plugins/computer/`. No feature code in `loop.ts`, `http.ts`, `db.ts`, `prompt.ts` or `snapshot.ts`. The only core file touched is `S/slots.ts` (plumbing types), once, in BC-2.
- Per `CLAUDE.md:28-30`, each package adds `packages/desktop/e2e/pr/<slug>.spec.ts` and runs `pnpm typecheck && pnpm test:scoped`, never the full suite.
- Tests start from fakes: `useSandbox` (`P/sandbox.ts:14`), `FakeBox` and `FakeClaude` (`S/testutil.ts:71,22`), `BOATHOUSE_FAKE_PROVIDER` with `BOATHOUSE_FAKE_SCRIPT` (`S/providers/fake.ts`), swappable `probes` (`P/tool.ts:20-24`). Anything that needs real Docker is gated by `BOATHOUSE_DOCKER_TESTS` (pattern `P/isolation.docker.test.ts:15`). Anything that needs a real sign-in or a real model is listed as manual QA.
- Image rule: any Dockerfile change bumps the tag and keeps `FROM node:20-bookworm@sha256:...` (`packages/server/docker/box-display/Dockerfile:3`). No `latest`, no `curl | sh`, no download at build time except Debian `apt` with `--no-install-recommends`; no pinned apt versions (`P/image-pin.test.ts` forbids them, per K2). Every tag bump edits all of these: `Dockerfile:1`, `P/docker.ts:158`, `packages/server/package.json:17`, `P/apple-container.test.ts:38,58`, `P/isolation.docker.test.ts:12`, `P/chromeimport/chromeimport.docker.test.ts:13` (under `S/plugins/`), `packages/desktop/e2e/chromeimport.spec.ts:15`, `docs/apple-container-eval.md:28,35`, and `P/image-pin.test.ts` (packages, users, `sudo`, broker flags, `EXPOSE`).

## 1. What full control means here

Owner direction: Freefall-style control of the Bot's computer, any model, speed not a goal, no live video.

| Capability (Freefall sense) | In this design | Where |
|---|---|---|
| Read any app through accessibility | AT-SPI tree of every window in the box, merged with the Chromium page map into one numbered list | BC-4 |
| Act by element | press, focus, set text, select, by element number (a11y action first, center click as fallback) | BC-4 |
| Act by mouse and keyboard | add key down/up, hold, mouse down/up, modifier clicks, ctrl+scroll, zoom, small screenshots | BC-3 |
| Manage windows and launch apps | list, focus, close, move, resize, launch (new tool, argv only) | BC-3 |
| Clipboard | read and write the box clipboard | BC-3 |
| Run commands | already works: `box_shell`, 570 s foreground, 3600 s background (`P/tools.ts:82`) | unchanged |
| Files in and out | already works: `box_read_file`, `box_write_file`, `deliver`, `~/files` mount | unchanged |
| Work with any model | tool-calling model without vision drives by text tree; vision model gets screenshot plus tree | BC-5 |
| Long tasks | owner-opened, time-boxed grant plus a higher, owner-set action cap | BC-6 |
| Install software | out of this program: no root path for the Bot (decision D2) | none |

Not in scope: live video, audio, a macOS or Windows guest, the owner's real Mac (`agent_desktop` keeps its own gate, `P/desktop.ts:11`).

What stays, for every package:
- Confirm before login, payment and send. Browser clicks and Enter are classified by `prepare` (`P/tool.ts:167-183`, `P/password.ts:24-33,95-105`). Under Skip only payment and send still ask (`S/feel.ts:517-520`); login does not. BC-2 closes that for the `computer` tool.
- No typing into password fields. Today this is cosmetic for the Bot (K2 item 14, BC-2 fixes it).
- Owner take-over and Stop: `controlFor` and `blocksBot` before and right before each action (`P/tool.ts:201,218`, `P/control.ts:85-88`), `request_handoff`, `halt`, `haltAgent` (`P/index.ts:117-118`), Stop box (`P/index.ts:175`).
- Audit: one `computer_action` row per acting call (`P/tool.ts:220`), typed text redacted (`auditRedact`, `P/tool.ts:186`), new rows for grants.
- Taint: `untrusted: ['computer', ...]` (`P/index.ts:81`) and `gateWhenTainted: true` (`P/tool.ts:184`). Every new text source (a11y names, clipboard, terminal text) is untrusted exactly like a screenshot.
- Container: `HARDENING_FLAGS` = `no-new-privileges`, pids 512, drop `NET_RAW` and `SYS_ADMIN` (`P/docker.ts:146-148`); no `sudo`, `passwd -l root`, `box` and `chrome` users with no shared group (`Dockerfile:52-54`); no `-p` and no `EXPOSE`. On the Apple backend `--security-opt` and `--pids-limit` are dropped (`P/backend.ts:75`), so no claim in this design may rely on `no-new-privileges` there.
- Argv-only exec: model text never goes into a shell string.
- No published host ports. a11y and the clipboard use unix sockets and `docker exec`.

An honest limit to keep in view (K2 M8): Xvfb runs with `-ac` and x11vnc with no password (`packages/server/docker/box-display/box-display`), so the Bot's shell can already screenshot, type into and read the clipboard of the `chrome` windows. The separate a11y buses in BC-4 protect only the accessibility text, not the whole isolation story.

## 2. Today versus target

| Area | Today (evidence) | Target |
|---|---|---|
| Models that get `computer` | Claude only; BC-1 adds every vision model (`P/index.ts:77`, BC-1 spec) | Any tool-calling model: vision gets screenshot plus tree, no-vision gets text tree (BC-5) |
| Reading apps | Chromium page map only (`P/pagemap.ts:329-331`); no AT-SPI in the image (`Dockerfile:9-45`) | Page map plus AT-SPI for every GTK app and Chromium UI (BC-4) |
| Acting by element | Center click at a pixel (`P/tool.ts:249-253`) | press, focus, set text, select with stale check (BC-4) |
| Mouse and keyboard | 16 actions; no key down/up, hold, button down/up, modifier click, zoom; `scroll_amount` schema says number but `int()` rejects non-integers (`P/tool.ts:28,158`, `P/docker-display.ts:20-23,46`) | Added (BC-3) |
| Windows, launch | Only shell `xdotool` (taint-gated, `P/tools.ts:33`) or the dock | `computer_window` tool (BC-3) |
| Clipboard | None for the Bot (`P/rfb-filter.ts:61-62` is owner-only) | read and write, capped, redacted (BC-3) |
| Argv exec in the box | None for model-facing code: `Sandbox.exec` runs `bash -lc <string>` (`P/docker.ts:451`, `S/slots.ts:42`) | One generic argv exec (BC-2) |
| Typing into a password field by the Bot | Not refused; only checked while the owner holds the screen (`P/tool.ts:141,262`); `passwordFocused` fails open (`P/password.ts:123`) | Hard refusal, fail closed (BC-2) |
| Login under Skip | Auto-approved (Skip waives destructive: `S/approvals.ts:412-419`; floors are vault, send, payment: `S/feel.ts:517-520`) | Refused with a hand-off message for `computer` (BC-2) |
| Per-action cards on long tasks | Taint forces a card on every call after the first, even under "Let the Bot decide" (`S/toolpipeline.ts:27-31`, `S/loop.ts:2084-2085`); 60 actions per turn (`P/tool.ts:14`) | Grant keyed to one chat for N minutes; cap 60 default, owner can raise (BC-6) |
| Context fit | Page map fixed 8000 tokens (`P/pagemap.ts:9`); loop keeps 2 images (`S/loop.ts:1610`) | Budget scales with `capsOf(model).contextWindow` (BC-5) |
| Image | `boathouse-box-display:2` | `:3` (BC-3), `:4` (BC-4) |

## 3. Packages

Order: BC-2, BC-3, BC-4, BC-5, BC-6. BC-6 may start after BC-2 but must land after BC-5 (shared `index.ts`). Files shared by several packages are named under Depends on.

### BC-2: Argv exec slot, plus hard Bot-side refusals

Findings:
- The only exec a plugin can use takes a shell string: `Sandbox.exec(agentId, command: string)` runs `timeout ... bash -lc <command>` (`S/slots.ts:42`, `P/docker.ts:451`). `ExecOpts.as` can only be `'screen'` (`S/slots.ts:25`). Any new window, clipboard or launch code would otherwise build shell strings from model text (K2 M1).
- Argv exec already exists inside the plugin for file ops: `execRun(... ['exec','-i', ...who(agentId), name, 'timeout','-k','5', String(sec), ...args])` (`P/docker.ts:466`); the display uses `run(['exec', name, ...ENV, 'xdotool', ...args])` (`P/docker-display.ts:136`).
- The Bot can type into a password field: `held()` checks the field only when `control.active(id)` (`P/tool.ts:141,262`), and `blocksBot` already stops every Bot action then (`P/control.ts:85-88`), so the check never fires for the Bot. `prepare` only classifies clicks and Enter or Space (`P/tool.ts:176-181`, `P/password.ts:36-42`). A click into a password input is already `login` because the facts text includes `type=password` (`P/password.ts:12,66`); Tab, autofocus and `key` after focus are not covered (K2 M6).
- `passwordFocused` returns false when the browser cannot answer (`P/password.ts:119-124`). That is fail-open.
- `_sensitive: 'login'` only sets `destructive` (`P/tool.ts:183`); Skip waives destructive (`S/approvals.ts:412-417`). So with the Bot's Skip permissions on, a login click runs without a card.
- The shell guard regex lists only xdotool-class programs (`P/tools.ts:33`), so a Bot shell can run `xclip`, `wmctrl` or an AT-SPI script after untrusted content without a card (K2 correction 12).
- `docker exec` for `display.input` takes no abort signal (`P/docker-display.ts:133-138`); global Stop may let one more action finish (UNVERIFIED at run time).

Required change:
- `S/slots.ts` (plumbing type only): add `Sandbox.execArgv?(agentId, argv: string[], o?: { as?: 'screen' | 'bot'; input?: string; timeoutSec?: number; signal?: AbortSignal; detach?: boolean }): Promise<ExecResult>`. No `root` value, by design (decision D2). `argv` must be a non-empty array of strings without NUL; the first element is the program. No shell.
- `P/docker.ts`: implement `execArgv` next to `exec` using `execRun` and `who()`: `exec [-i] [-d] -u <user> <box> env DISPLAY=:1 timeout -k 5 <sec> <argv...>`. Clamp timeout 1 to 600 s. `detach` uses `exec -d` for GUI launches. Whether `container exec -d` works on the Apple backend is UNVERIFIED; if not, `detach` returns an error there and BC-3 launch reports it.
- `P/sandbox.ts` and `P/testutil` fakes (`S/testutil.ts` `FakeBox`): add the same method so tests see argv arrays.
- `P/password.ts`: add `passwordGuard(ctx, id): 'password' | 'clear' | 'unknown'`. `unknown` means a live Chromium could not answer; it is treated as `password` for typing.
- `P/tool.ts` `run()`: before any `type`, `type_element`, `key` with printable text or `ctrl+v` and `ctrl+shift+v`, call the guard and return a plain refusal ("A password field is focused. Ask the owner to type it: use request_handoff"). Keys that leave the field (`Tab`, `shift+Tab`, `Escape`) stay allowed. This is a hard refusal in `run()`, not a card, because Skip waives cards.
- `P/tool.ts` `run()`: add `autoApproved(c)`: true when `ctx.agents.get(id).skipPermissions` or any `ctx.plugins.list()` entry's `sessionSkip(ctx, t)` is true (same expression as `S/loop.ts:51`, kept local to the plugin). When `autoApproved` and the prepared `_sensitive` is `login`, return a refusal that says to use `request_handoff`. Payment and send still reach the kernel floors (`S/feel.ts:519-520`). This applies to the `computer` tool only. Owner may veto: decision D1.
- `P/tools.ts:33`: extend `DRIVES_SCREEN` with `xclip|xsel|wmctrl|xprop|xwininfo|gtk-launch|Atspi|pyatspi|gi\.repository|box-a11y|box-ax`.
- Pass `c.signal` into `display.input` where the slot allows it (`S/slots.ts` `input(agentId, a, o?: { signal })`, optional).

Tests:
- `P/docker.test.ts` with a fake `run`: `execArgv` builds an argv array with no `bash -lc`; a string with spaces, quotes and `$(...)` stays one element; `input` goes to stdin, never argv; timeout clamp; `detach` adds `-d`; a non-isolated box has no `-u`.
- `P/computer-tool.test.ts` (fake sandbox, `probes.password` stubbed): `type`, `type_element`, `key a`, `key ctrl+v` refused with `control.active` false when the guard says `password`; refused when it says `unknown`; `key Tab` allowed; typing allowed when `clear`; refusal text names `request_handoff`.
- Same file: `skipPermissions` true plus `_sensitive: 'login'` refuses; Skip off still returns the normal card path; payment and send under Skip are unchanged (kernel floor); `sessionSkip` from a fake plugin also counts.
- `P/tools.test` style: the regex catches `xclip -o`, `wmctrl -l`, `python3 -c "import pyatspi"` and still lets `ls` through.
- Loop-level `FakeClaude` run: Bot with `skipPermissions` and a scripted login click returns the refusal, no click reaches `display.input`.
- Gated (`BOATHOUSE_DOCKER_TESTS`): `execArgv` runs `echo` with a hostile argument as a single argument and `id -u` gives the `box` uid.
- Manual QA: focus a real password input by Tab on a local test page and confirm the Bot cannot type.

Blocking in review:
- Any `bash`, `sh -c` or string concatenation built from tool input in the new exec path.
- A `root` or `as: 'root'` option anywhere in the slot.
- Password refusal that is a card (Skip waives it) or that fails open when Chromium is live.
- Any edit to `loop.ts`, `snapshot.ts`, `prompt.ts`, `http.ts`, `db.ts`, or a change to `HARDENING_FLAGS`.
- A claim in the PR that depends on `no-new-privileges` on the Apple backend.

Depends on: BC-1. First to touch `S/slots.ts`, `P/docker.ts`, `P/tool.ts` (`run()`), `P/password.ts`, `P/tools.ts`. Every later package lands after it.

### BC-3: Input, windows and clipboard, plus image `:3`

Findings:
- Existing actions are listed at `P/tool.ts:28`; `middle_click`, `triple_click`, `mouse_move` and `cursor_position` already exist (the earlier brief was wrong about these).
- Missing: key hold and down/up, separate button down/up, drag with a non-left button or a path, modifier on click and scroll (`--clearmodifiers` clears them, `P/docker-display.ts:41,44`), region zoom at native resolution (`P/docker-display.ts:125-131` returns whole frames), a small-frame request from the tool (`display.screenshot` already takes `maxWidth`, `P/docker-display.ts:126`).
- `scroll_amount` is a free `number` in the schema (`P/tool.ts:158`); `int()` rejects 2.5 at run time (`P/docker-display.ts:46`).
- Window control exists only as shell `xdotool` (taint-gated) or the dock. `look()` already reads the active window class and title (`P/tool.ts:113`).
- No clipboard tool; `xclip` and `wmctrl` are not in the image (`Dockerfile:9-28`). The owner's noVNC clipboard is dropped unless the owner holds control (`P/rfb-filter.ts:61-62`). The X server has no auth (`-ac`), so the clipboard is shared by `box` and `chrome`; whatever Chromium copied is readable by a Bot shell once `xclip` exists.
- `type` is capped at 2000 characters at 12 ms each (`P/docker-display.ts:13,41`); pasting is the way to enter long text.
- `DisplayAction` union is at `S/slots.ts:31-36`; new kinds are generic display input, not feature code.
- The model is not told that owner attachments are in `~/files/.attachments/<id>/` (`P/index.ts:178`, `S/plugins/files/attach.ts:35-43`).

Required change:
- `S/slots.ts`: extend `DisplayAction` with `keydown`, `keyup`, `hold` (key, seconds 0.1 to 10), `mousedown`, `mouseup`, `zoom` (region) and an optional `modifiers` on `click` and `scroll`. This is the one more edit to `slots.ts`; types only.
- `P/docker-display.ts`: `xdotoolArgs` cases for each (validated by `int()` and the `KEYS` regex `^[A-Za-z0-9_+\- ]{1,100}$`); `hold` is one call `keydown K sleep S keyup K`, followed by a second `keyup K` exec if the first fails; modifiers become `keydown` before and `keyup` after in the same call; `zoom` crops the `scrot` frame with ImageMagick (region as integers passed as positional parameters of the existing `sh -c`, as width is today at `P/docker-display.ts:128`) and scales to at most `max_width`.
- `P/tool.ts`: add actions `key_down`, `key_up`, `hold_key`, `mouse_down`, `mouse_up`, `zoom`, `clipboard_read`, `clipboard_write`; add optional `modifiers`, `button`, `path` (max 20 points) and `max_width` (16 to 1280, default 1280) to the schema; `scroll_amount` becomes `integer`; `zoom` joins `SILENT` (`P/tool.ts:30`); new acting actions count against the cap and are audited; `auditRedact` covers `text` and clipboard text. Password guard from BC-2 covers `hold_key`, `key_down` with printable keys and `clipboard_write` followed by paste.
- New `P/windows.ts`: tool `computer_window` (separate tool so the main schema stays small for weak models). Actions `list` (silent), `focus`, `close`, `move`, `resize`, `maximize`, `minimize`, `launch`. Everything goes through `execArgv`: `list` runs `wmctrl -lGp` and parses server-side; `focus` and `close` take an id that must be in the last `list` result and match `^0x[0-9a-f]{1,8}$`, run `wmctrl -i -a|-c <id>`; `launch` takes an `app` id matching `^[a-z0-9._-]{1,60}$` that must exist in the box's `.desktop` set (listed by `ls` argv), run `gtk-launch <id>` detached as `box`. No window title ever reaches argv. Surface `computer`; `close` is `destructive` and its card shows the window title. Runs as `box`, never `chrome`.
- Clipboard: `xclip -selection clipboard -o` and `-i` through `execArgv`, text on stdin, cap 100000 characters, output through `redactSecrets` (as `P/pagemap.ts:1,224`), and the result is untrusted text (the tool is already in `untrusted`). Tool text states that the box clipboard is shared with the browser.
- `P/index.ts`: register `computer_window` in the same `forProvider` branch as `computer` (vision list for now; BC-5 changes the gate); one `guide` sentence about `~/files/.attachments/<id>/`.
- Image `boathouse-box-display:3`: add `xclip wmctrl x11-utils libgtk-3-bin mousepad jq ripgrep less unzip zip` and one PDF viewer and one image viewer (`zathura`, `feh`; the lighter choice). GUI LibreOffice is decision D3 and is not included. No change to users, no `sudo`, no setuid, no capability, no port, base digest unchanged.
- `P/image.ts` or the build docs: nothing else.

Tests:
- `P/docker-display.test.ts`: argv for each new action; bad key names, regions and coordinates throw before any exec; `hold` sends `keyup` after a failed first exec; modifiers wrap the click in one call.
- `P/computer-tool.test.ts`: each action reaches `display.input` with the right `DisplayAction`; `zoom` is silent and attaches an image; non-integer `scroll_amount` rejected by the schema; actions count to the cap; password guard refuses `hold_key` and `clipboard_write` plus `ctrl+v`; clipboard read is redacted and capped; `blocksBot` stops each new action.
- `P/windows.test.ts` (fake `execArgv`): `list` parses `wmctrl` output; `focus` of an id not in the list is refused; a title like `x; rm` never appears in argv; `launch` of an unknown app is refused; `close` always asks.
- Capability test: tool list for `openai:gpt-6.1-terra` and `local:llava-1.6` contains `computer_window`; `local:llama-3-8b` does not (until BC-5).
- `P/image-pin.test.ts`: new packages present, no `sudo`, no `EXPOSE`, no pinned versions, tag is `:3`.
- Gated Docker: GUI app opens as `box` and shows in `wmctrl -l`; `xclip` write then read round trip (xclip forking under `exec` may hang: UNVERIFIED, this test decides); `hold`, `mousedown`, `zoom` work on the real screen; `box` still cannot read `/home/chrome` (existing `isolation.docker.test.ts`); `docker inspect` still shows `no-new-privileges` and the two dropped caps.
- Manual QA: with a vision model, copy text in pcmanfm and paste into mousepad.

Blocking in review:
- Window titles, app names or clipboard text in an argv or shell string; ids not checked against the last `list`.
- A new image package that adds `sudo`, a setuid helper, a listening service or a port.
- Tag not bumped everywhere listed in the common rules, or the base `FROM` digest changed or removed.
- `clipboard_read` without `redactSecrets` and the cap.
- Feature code outside `plugins/computer/`.

Depends on: BC-2 (argv exec, password guard; shared files `S/slots.ts`, `P/tool.ts`, `P/docker.ts`, `P/tools.ts`). Lands before BC-4 (shared `Dockerfile`, tag, `P/tool.ts`, `P/image-pin.test.ts`) and before BC-5 and BC-6 (shared `P/tool.ts`, `P/index.ts`). BC-1 gate.

### BC-4: Read any app through accessibility, act by element, safety from the tree, image `:4`

Findings:
- The page map is Chromium only; it returns '' otherwise (`P/pagemap.ts:329-331`). `axtree.ts` is for the owner's Mac (`P/axtree.ts:1-3`).
- No `at-spi2-core`, `dbus`, `python3-gi` in the image (`Dockerfile:9-45`). Screen and Chromium belong to `chrome`; the Bot's apps to `box` (`P/docker-display.ts:62-63`, `packages/server/docker/box-display/box-term-listen`), so there are two buses. A shared bus would let the Bot's shell read logged-in page text. Keep two.
- Chromium builds an accessibility tree only with `--force-renderer-accessibility`; the spawn line is `box-cdp-broker:11` and the broker flags are pinned by `P/image-pin.test.ts` (`--remote-debugging-pipe`, no port flags). Whether the flag alone is enough is UNVERIFIED.
- Element numbers are replaced every look and nothing says which look a number came from (`P/pagemap.ts:93-97,333-337`).
- Native windows are not classified for login, payment or send: `withCdp` returns undefined off a web page (`P/password.ts:107-113`), comment at `P/tool.ts:166`.
- `box_shell` could drive GUI apps through a python AT-SPI script outside the tool's gates; BC-2 widens the regex.
- Chromium URL policy blocks only `file://*`, `devtools://*`, `chrome://settings/*` (`P/docker.ts:421`); with a11y `set_text` on the omnibox a Bot could reach `chrome://password-manager`.
- AT-SPI role names, VTE text exposure and whether lxterminal, pcmanfm and GTK dialogs appear in Xvfb are UNVERIFIED; the gated test settles them.

Required change:
- Image `boathouse-box-display:4`: add `at-spi2-core dbus dbus-x11 python3-gi gir1.2-atspi-2.0`; new `box-a11y` (python3, argv commands `snapshot`, `act`, `at`, `focus`); `box-display` and `box-term-listen` start one session bus per user (`chrome`, `box`); `box-env.sh` sets the toolkit accessibility variables; `box-cdp-broker` adds only `--force-renderer-accessibility`. No `sudo`, no capability, no port.
- `box-a11y` contract (JSON): window list with app, title, focused, rect, `a11y` true or false, and nodes with opaque `id`, role, name, value, states, actions, rect, and context facts (inside a form, editable sibling). Hard limits: 800 nodes, depth 14, 4 s, name 200 chars, value 400. Password elements always return an empty value and the state `password`. `act` verbs: `press`, `focus`, `set_text` (text on stdin only), `select`, `expand`, `scroll_to`; model-supplied `--role` and `--name` are passed as `--name=VALUE` so a value starting with `--` is never a flag. The helper refuses `set_text` on a password element on its own, as defense in depth.
- New `P/a11y.ts`: `a11yArgs` whitelist (verbs, ids `^[A-Za-z0-9_.:/|-]{1,200}$`, integers by `int()`), `parseSnapshot` (strict, drops malformed nodes), `mergeLook` (page map first, then native nodes, focused window first), registry `n -> {src, user, id, role, name, rect, facts}` with a `Look #k` counter, and rendering `[n] role "name" ="value" {states}`. Runs via `execArgv` as `chrome` and as `box` in parallel. A non-isolated old image has no `-u` and gets "no accessibility on this computer".
- `P/tool.ts` `look()`: attach the merged list (`P/tool.ts:116-119`); `elementCenter` falls back to the registry rect; new actions `press_element`, `focus_element`, `set_text`, `select_element`; optional `label` for a stale check ("Element [n] is now X, not Y. Take a new look."); the helper's `--role/--name` check is the second stale guard (exit 3). `click_element` and `type_element` try the a11y verb first and fall back to the center click.
- `P/password.ts`: `factsFromNode` builds `Facts` from a node (`password text` is `type=password`, button roles are `BUTTON`, the node's name and description feed `classifyControl`), then the existing pure `kindOf` (`P/password.ts:25`); `rank` exported to take the stricter of CDP and a11y. Coordinate clicks in a native window ask the helper (`at X Y`); if a window claims `a11y: true` and the helper cannot answer, fail closed to `send`. A window with `a11y: false` is "not seen" (documented, unchanged). `passwordGuard` also asks a11y so BC-2's refusal covers native apps. Terminal windows: see BC-6.
- `P/docker.ts:421`: add `chrome://password-manager/*` to `URLBlocklist`.
- Taint: the a11y list is untrusted text (the tool is already in `untrusted`); names and values pass `redactSecrets`.

Tests:
- `P/a11y.test.ts` (pure, fixture JSON): valid, malformed and truncated nodes; `a11y: false` window; a password node whose value must never appear in output or audit; merge order; `Look #k` and stale-label message; `--name=VALUE` form; ids that fail the regex.
- `P/docker-display.test.ts`: argv for `a11y` calls is `exec -u box|chrome <box> env DISPLAY=:1 box-a11y ...`; `set_text` text only in `input`.
- `P/computer-tool.test.ts` (fake `execArgv` returns fixture JSON): `press_element` sends the right id and role/name; `set_text` puts text on stdin; fallback to a center click when no action; login, payment, send, password classified from nodes through `prepare`; unlabelled native button fails closed to `send`; native coordinate click with a helper error fails closed.
- `P/image-pin.test.ts`: a11y packages present; broker line gains only `--force-renderer-accessibility`; tag `:4`; no `EXPOSE`.
- Gated Docker `P/a11y.docker.test.ts`: print the role list for lxterminal, pcmanfm and Chromium on a `data:` page; `act press` changes the page; `set_text` read back through CDP; stale exit 3; `box` helper cannot see Chromium nodes; xterm reports `a11y: false`; isolation test still passes.
- Manual QA: a real model drives pcmanfm to create a folder by element only.

Blocking in review:
- A shared bus, a shared group, or any way for the `box` helper to read `chrome` windows.
- `set_text` or `type_element` into a `password text` element, or any password text in output, logs or audit.
- Unlabelled or unanswerable native controls that pass as safe.
- Model text in a flag position (`--name VALUE` without `=`), or in a shell string.
- More than one new broker flag, or any port or `EXPOSE`.
- Changing the base digest or dropping hardening flags.

Depends on: BC-3 (shared `Dockerfile`, tag `:3` to `:4`, `P/image-pin.test.ts`, `P/tool.ts`, `P/docker-display.ts`); BC-2 (argv exec, password guard, `P/password.ts`, `P/tools.ts`). Lands before BC-5.

### BC-5: Any tool-calling model drives the computer (text tree mode, context-scaled)

Findings:
- After BC-1 the gate is `!!model && capsOf(model).vision`, with cursor and grok excluded by name (BC-1 design item 4). A model without vision gets no `computer` at all, though the a11y tree and page map are text.
- `capsOf(model).tools` is the constant `true` in every provider row (`S/providers/caps.ts:60-67`) and `resolve` copies it (`S/providers/caps.ts:94-101`); `ModelOverride` has no `tools` field (`packages/protocol/src/index.ts:94`). So a `none` mode keyed on `tools: false` could never fire (K2 item 15). Every model the loop offers tools to is tool-calling; the real split is vision or not.
- `vision` for custom and local models is a name regex guess that the owner can correct (`S/providers/caps.ts:50`, K2 M4; `gemma3:12b` is missed, K1 F12). Unknown vision is "no vision", which is exactly the tree mode.
- `ToolCtx` has no model field (`S/tools/types.ts:52-80`), so a tool cannot learn the mode in `run()`; the mode must be fixed when `forProvider` builds the `ToolDef` (closure).
- Every look takes a screenshot and attaches it (`P/tool.ts:92-107,243,255,269`); for a blind model the wire swaps in `IMAGE_NOTE`, "do not guess" (`S/providers/wire.ts:82,95,106`), which makes the model give up.
- The page map keeps only interactive elements (`P/pagemap.ts:5-6,214-221`), so a blind model cannot read page text; the `done` check needs evidence in URL, title, dialog or map text (`P/feedback.ts:66-70`).
- Page map budget is a fixed 8000 tokens (`P/pagemap.ts:9`); `LOCAL_DEFAULT_WINDOW` is 32768 (`S/providers/caps.ts`). The loop keeps 2 images (`S/loop.ts:1610`), a core number this package must not change.
- The loop notice about images fires only for owner-sent images (`S/loop.ts:52,1313-1316`); it does not cover tool-result images, so tree mode needs its own tool text.
- Cursor and grok CLIs are tool-calling with no vision (`S/providers/caps.ts:63`). In tree mode no image is sent, so BC-1's reason for excluding them (unproven image pass-through) no longer applies; whether their loopback-MCP tool results carry plain text back to the model is UNVERIFIED (`S/plugins/cli-chat/client.ts:324,403`).

Required change:
- `P/index.ts` `forProvider(provider, ..., model)`: replace `offersScreen` by `screenMode(provider, model): 'full' | 'tree' | 'off'`. `full` when `capsOf(model).vision`; `tree` otherwise; `off` only for the one named exception (cursor and grok) until manual QA clears D4, and for a missing model with a non-Claude provider (today's behavior). No other provider-name test. Claude ids resolve through `capsOf` like any other. The `box_shell` text (`shellWithoutComputer`, `P/tools.ts:29`) follows `off` only.
- `P/tool.ts`: `computerFor(mode, budget)` returns the `ToolDef`. `full`: today's schema plus the BC-3 and BC-4 actions and a sentence "prefer element actions to coordinates". `tree`: no screenshot text, no `coordinate` or `start_coordinate` properties, no `screenshot`, `zoom` or `mouse_*` coordinate actions; actions `look`, `press_element`, `focus_element`, `set_text`, `select_element`, `click_element`, `type_element`, `type`, `key`, `scroll`, `wait`, `done`, clipboard and `computer_window` (text). The result of a look is the tree only: `shot()` is not called, nothing is attached, no `scrot`. Description tells the model it cannot see the screen and that windows marked "no accessibility tree" can only be driven by keyboard, with `box_shell` for command work.
- `budget = clamp(floor(0.05 * capsOf(model).contextWindow), 1500, 8000)` tokens, shared across the whole look: focused window up to 5/8, others 3/16 each, overflow printed as `...N more in <window> (call look with window= or query=)`. `look` takes optional `window` and `query` and re-runs `snapshot --scope` or `--query`. In `full` mode on a small window, request `max_width` 640 for the screenshot instead of 1280. Both are plugin-side; the loop's 2-image cap is untouched.
- `P/pagemap.ts`: `formatPageMap(frames, { readable })`; when `readable`, also keep headings, paragraphs, static text, cells, alerts and status as unnumbered `  · heading "..."` lines (same redaction, dropped first when over budget). Only `tree` mode passes it; `full` output stays byte-identical to today.
- `P/feedback.ts`: in `tree` mode the observation signature is a hash of the tree text (`Observation.shot` is just a string, `P/feedback.ts:8,16,36`); `elementLines` also reads the `·` lines so diffs and `checkDone` see them. Note for reviewers: a hostile page can print its own evidence text and pass `done` (K2 item 20); accepted, documented.
- Unreadable window for a blind model: one plain sentence per window ("no accessibility tree; you can type and press keys but not read it; use box_shell or ask the owner for a model with vision"). Never an empty result.
- Cache and context panel: model already flows to `forProvider` through BC-1 at `S/loop.ts:1096,2173`, `S/context.ts:68`, `S/plugins/ctxpanel/system.ts:13`; the snapshot cache key must differ by model for the same provider (BC-1 risks section). No new core edits.

Tests:
- Capability table (no names in code, only caps): `openai:gpt-6.1-terra` full; `local:llava-1.6` full; `local:llama-3-8b` tree; a local model with an owner `vision: true` override full; `claude-cli` full with and without a model; cursor and grok off (until D4); non-Claude provider with no model off. The `box_shell` text matches. A grep-style test (like `S/plugins/toolrefs.test.ts`) that `plugins/computer/` contains no provider-name comparison except the one named exclusion constant.
- `P/computer-tool.test.ts`: tree mode produces no image part, no `attach`, no `scrot` call; full mode attaches one image and the tree; budget at window 32768 is 1638 tokens and at 1,000,000 is 8000; `window` and `query` re-run the helper; stale label; no-a11y sentence for a blind model; cap, `blocksBot`, audit and taint unchanged.
- `P/pagemap.test.ts`: `readable` on keeps headings and paragraphs unnumbered, off by default, existing fixtures unchanged.
- `P/feedback.test.ts`: tree hash drives "the screen changed".
- Wire test: a tree-mode tool result contains no image block, so `parts(m, false)` emits no `IMAGE_NOTE` (`S/providers/wire.ts:95,106`).
- Fake-model e2e: `BOATHOUSE_FAKE_PROVIDER` script calls `look` then `press_element` on a fixture tree.
- Manual QA (needs a real model): a local non-vision tool-calling model fills a form in the box browser by element only; a vision model finishes the same task in full mode. Cursor and grok tree-mode round trip is the D4 check.

Blocking in review:
- Any new provider-name or model-id comparison (the single named exclusion excepted), or a gate on `capsOf(...).tools` (always true).
- An image part, thumbnail or `scrot` call in tree mode.
- Any edit to `loop.ts`, `snapshot.ts` or `wire.ts` (the wire already handles images; the 2-image cap stays).
- `full` mode output that changes for existing Bots other than the added actions and tree.
- Page text lines that skip `redactSecrets`.

Depends on: BC-1 (model argument, `offersScreen`), BC-4 (tree and registry), BC-3 (actions, `computer_window`). Shared files with BC-4: `P/tool.ts`, `P/pagemap.ts`, `P/feedback.ts`, `P/tools.ts`; with BC-6: `P/index.ts` (BC-5 first). Needs D4 before cursor and grok are enabled.

### BC-6: Owner-opened drive grant and a higher action cap

Findings:
- The loop's Skip rule is chat-wide, not tool-wide: `skipOf` ORs the Bot's `skipPermissions` with every plugin's `sessionSkip(ctx, t)` (`S/loop.ts:51`), and `skipSource` is always true (`S/feel.ts:510`), so a grant also reaches routines and heartbeats of the same session id. The hook receives `Target` only; there is no source (`S/plugins/types.ts:145`). Missions key by `t.mSessionId` (`S/plugins/missions/index.ts:60`).
- Under Skip the only kernel floors are vault, send and payment (`S/feel.ts:517-520`); login, destructive shell commands, `deliver` and danger-list hits are waived (`S/approvals.ts:412-419`). The earlier draft claimed the opposite (K2 W1, W2).
- Taint forces a card on every computer call after the first and bars standing grants (`S/loop.ts:2051,2084-2085`, `S/toolpipeline.ts:27-31`). `sessionSkip` is the only plugin hook that waives taint; `waiveCard` never waives it (`S/plugins/types.ts:147`).
- `denyTool(ctx, t, def)` can refuse a tool for a chat but gets no input (`S/plugins/types.ts:142`; called at `S/loop.ts:1998`). It can narrow a grant to the screen tools.
- Typing into a terminal emulator window runs shell commands without `box_shell`'s egress and destructive checks (`P/tools.ts:33-34,48-54`).
- Per-turn cap is the constant 60 (`P/tool.ts:14,211-216`), imported by `agent_desktop` (`P/desktop.ts:9,193`). An approval card button to open a grant has no hook: `present()` returns only title and fields (`P/tool.ts:190`).
- UNVERIFIED: whether an owner chat and its routines always have different `mSessionId`; the loop-level test below decides.

Required change:
- New `P/grant.ts`: in-memory map `mSessionId -> { agentId, until, openedAt }`. Never persisted (a restart drops it, like `P/control.ts:13-16`). Opened only by the owner: route `POST /api/agents/:id/computer/grant {sessionId, minutes: 5|15|30|60}` behind `denyNonOwner` (pattern `P/index.ts:174-175`). Minutes are a fixed set. Desktop UI is a select (known option set) on the Screen panel, wording "Dev mode" untouched; the server route works without the UI. No approval-card button (no hook; a generic hook would be its own package).
- `P/index.ts`: `sessionSkip: (ctx, t) => grant.active(t.mSessionId)`; `denyTool`: while a grant is active in that chat, refuse every tool except the computer plugin's screen tools (`computer`, `computer_window`, `request_handoff`), `box_read_file`, `box_list_directory`, `box_view_image`, `job_status`, and chat-internal tools the implementer lists from the registry; refuse `box_shell`, `box_write_file`, `box_edit_file`, `deliver`, every `outbound` or `destructive` tool of other plugins, with text saying the grant covers the screen only. This keeps the Skip waiver from reaching tools the owner did not mean.
- Grant ends on: expiry (injected clock), the `done` action passing its evidence check (`P/tool.ts:223-228`), owner take control, `request_handoff`, Stop box, Bot reset or delete, `halt`, `haltAgent`, a denied sensitive card, and the end of that chat session. Audit rows `computer_grant` start and end with minutes and reason; each action keeps its `computer_action` row; skipped cards are already audited (`S/approvals.ts` `approval_skipped`).
- Inside a grant (`autoApproved` from BC-2): login refused (BC-2); payment and send keep the kernel floor; typing into a terminal-class window (`lxterminal`, `xterm`, class list in the plugin) is refused with "use box_shell"; clicks and typing in a window with `a11y: false` or no a11y answer are set to the `send` floor so the owner is asked (fail closed; this only costs cards in a11y-less native windows); password guard unchanged.
- Cap: `P/tool.ts` gets `actionCap(ctx)` for the box tool only: plugin select `computerActionCap` in `settings.fields` (`P/index.ts:116`; options 60 default, 150, 300, 600; read with `ctx.settings.pluginSetting('computer', key)` as `P/desktop.ts:118`); hard ceiling 1000 constant in code; under an active grant at least 300. `MAX_ACTIONS_PER_TURN` stays exported as 60 for `agent_desktop`. The cap message says how to raise it.
- Taint is not cleared: `gateWhenTainted` on tools of other plugins is moot because `denyTool` blocks them during the grant.

Tests:
- `P/grant.test.ts`: opens only for the owner principal (pattern from `P/display.test.ts`); fixed minute set; expiry with an injected clock; ends on each listed trigger; keyed by session so another chat and another Bot are unaffected; never persisted.
- Loop-level `FakeClaude` (`S/testutil.ts:22`): two computer calls in one turn with `decide: true` raise a card for the second without a grant (proves K2/3.2) and none with a grant; a scripted login click under a grant is refused; payment and send still raise cards under a grant; `box_shell` and `deliver` calls under a grant are denied; a routine turn of the same Bot with a different `mSessionId` does not inherit the grant (this settles the UNVERIFIED item; if it fails, the grant must also check the turn source and the package stops for review).
- `P/computer-tool.test.ts`: cap default 60; setting 150 allows 150 and refuses the 151st; ceiling 1000 for any value; grant lifts to at least 300; `agent_desktop` still capped at 60 (`P/desktop.test.ts`); terminal-class typing refused under a grant; a11y-less window click returns the `send`-floor prepare result.
- Manual QA: owner opens a 5-minute grant on a real box, a vision model completes a multi-page form task; the owner takes control mid-run and the grant ends; the Stop button ends it.

Blocking in review:
- A grant that is agent-keyed or persisted, or that the Bot (any tool call) can open or extend.
- Any claim that login, `box_shell`, `deliver` or other-plugin outbound calls "still ask" inside a grant; they are denied by `denyTool` or refused in `run()`, not carded.
- A card-button or approval-code change in `S/approvals.ts`, `loop.ts` or `toolpipeline.ts`.
- Raising the `agent_desktop` cap, or a cap without a code ceiling.
- Free-text minutes in the route or UI.

Depends on: BC-2 (`autoApproved`, login refusal; shared `P/tool.ts`), BC-5 (shared `P/index.ts` and `P/tool.ts`; BC-5 lands first), BC-4 (for the a11y-less window rule; without BC-4 every native click would card). Desktop select is a small separate UI change in `packages/desktop`.

## 4. Open owner decisions

- D1. Login under Skip for the `computer` tool. Today a login click is auto-approved when the Bot has Skip permissions (`S/approvals.ts:412-419`). BC-2 refuses it and tells the Bot to use `request_handoff`. This matches "confirm before login", but changes Skip. Recommendation: yes. If no, delete that one bullet in BC-2 and the grant (BC-6) still refuses login.
- D2. Software install. A Bot has no root path; `pip --user`, `npm` and downloaded binaries work. A root `apt-get` through the server (earlier FC-3 idea) is not in this program: the Apple backend has no `no-new-privileges` (`P/backend.ts:75`), and root in the box can read `/home/chrome`. Options: none (recommended; BC-3 bakes in common tools), or a later fixed allowlist of packages on Docker only with a setuid scan after install.
- D3. GUI LibreOffice in the image. About +300 MB and slower builds; today only `-nogui` components exist (`Dockerfile:34-36`). Without it a Bot can render files but not open Writer or Calc windows. Not in BC-3.
- D4. Cursor and grok. BC-1 keeps them out by name. Tree mode sends no image, so they qualify by capability, but the tool-result text round trip through their CLIs is UNVERIFIED (`S/plugins/cli-chat/client.ts:324,403`). Choice: leave them off until a live check passes, or enable tree mode for them now. Recommendation: live check first (BC-5 manual QA), then remove the name exclusion.
- D5. Grant length options (5, 15, 30, 60 minutes) and cap options (60, 150, 300, 600; ceiling 1000). Defaults are mine; change if the owner wants different numbers.
