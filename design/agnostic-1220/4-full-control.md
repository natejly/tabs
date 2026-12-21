# Full control of the bot computer: what a Bot can do today, and a design to close the gap

Source: `/Users/natejly/Desktop/personal-agent/wt.noindex/int-base-1220` (origin/build, f1961cda9). Read-only research, 2026-12-20. Paths are relative to the checkout root. `P/` = `packages/server/src/plugins/computer/` unless stated. Short forms: `docker.ts` = `packages/server/src/plugins/computer/docker.ts`, `loop.ts` = `packages/server/src/loop.ts`, and so on.

Owner direction used here: (1) full control of the bot computer, in the Freefall sense, speed not a goal, no live video; (2) model agnostic: every feature is gated on what the model can do (tool calling, image input, context size), never on provider or name. BC-1 (`audit-1219/qa/fix-BC-1.md`) is treated as landed: `computer` goes to any model with `capsOf(model).vision`, cursor and grok stay out (BC-1 design item 4). This report builds on it.

## 1. Short verdict

The box is a real Linux desktop (Xvfb 1280x800, openbox, tint2 dock, Chromium, lxterminal, pcmanfm, LibreOffice components) and a Bot can see it, click, type and run shell commands there. Four things stop it from being "full control":

1. It can read only the browser as a structured interface. Every other app is pixels only (no accessibility tree in the box).
2. It cannot manage windows or launch apps except by shell or by clicking the dock, and it has no clipboard tool.
3. It cannot install system software (no root path at all), and software installs outside `/home/box` are not kept anyway.
4. Per-action approval plus a 60-action turn cap make a long GUI task stall. The code has a reusable session-level hook (`sessionSkip`) that fits a "let it drive for N minutes" grant.

One safety claim in the brief is not enforced for the Bot: "never type into password fields". The tool refuses typing into a password field only while the owner holds the screen, not for the Bot's own typing (section 3.7).

## 2. What a Bot can do today (the `computer` tool)

### 2.1 Actions and their xdotool mapping

`ACTIONS` is at `P/tool.ts:28`: `screenshot, left_click, right_click, middle_click, double_click, triple_click, mouse_move, left_click_drag, type, key, scroll, wait, cursor_position, click_element, type_element, done`.

Correction to the brief's "missing" list: `middle_click`, `triple_click` and `cursor_position` already exist. `mouse_move` exists too.

| Action | Maps to | Evidence |
|---|---|---|
| left, right, middle click | `mousemove X Y click --repeat 1 --delay 60 <1,3,2>` | `P/tool.ts:51-53`, `P/docker-display.ts:11,29-33` |
| double, triple click | same, `--repeat 2` or `3` | `P/tool.ts:54-55`, `P/docker-display.ts:30-32` |
| mouse_move | `mousemove X Y` | `P/tool.ts:56`, `P/docker-display.ts:34` |
| left_click_drag | `mousemove`, `mousedown 1`, `mousemove`, `mouseup 1` in one call | `P/tool.ts:57-60`, `P/docker-display.ts:35-38` |
| type | `type --delay 12 --clearmodifiers -- <text>`, 1 to 2000 chars | `P/docker-display.ts:13,39-41` |
| key | `key --clearmodifiers -- <names>`; names must match `^[A-Za-z0-9_+\- ]{1,100}$`, several names are separated by spaces | `P/docker-display.ts:10,42-44` |
| scroll | `mousemove` then wheel buttons 4 to 7, `--repeat` 1 to 50 | `P/docker-display.ts:12,45-46` |
| wait | server sleep, capped at 10 s | `P/tool.ts:15,229-233` |
| cursor_position | `xdotool getmouselocation --shell` through `box.exec` | `P/tool.ts:234-239` |
| screenshot | `scrot` then ImageMagick `convert -resize -quality 70`, base64; 1280 wide full, 320 wide thumbnail | `P/docker-display.ts:125-132`, `P/tool.ts:92-107` |
| click_element, type_element | element `[n]` from the Chromium page map, turned into its center coordinate, then a normal click (and type) | `P/tool.ts:203-209,249-260`, `P/pagemap.ts:329-339` |
| done | screenshot plus an evidence check | `P/tool.ts:223-228` |

Each acting call is one `docker exec ... xdotool` (`P/docker-display.ts:133-138`), then a 400 ms settle and a new screenshot (`P/tool.ts:34,267-273`). The display is fixed at 1280x800 (`P/docker-display.ts:8`, `packages/server/docker/box-display/box-display:10`).

Missing mouse and keyboard actions (xdotool has all of these):

- hold a key for a duration (`keydown` ... `keyup`); no `key_down` or `key_up`;
- `mousedown` and `mouseup` as separate actions (only a fixed left-button drag exists); no drag with the right or middle button, no multi-point path;
- click with a modifier held (ctrl-click, shift-click); the `key` action cannot hold across a click, and `--clearmodifiers` clears modifiers on each key call (`P/docker-display.ts:41,44`);
- scroll with a modifier (ctrl+scroll zoom); `scroll_amount` is a free number in the schema (`P/tool.ts:158`) but `int()` rejects a non-integer (`P/docker-display.ts:46`), so 2.5 errors at run time;
- zoom or crop of a screen region at full resolution (screenshots are always the whole screen, `P/docker-display.ts:125-131`), so small text in a 1280-wide frame downscaled for a small-context model cannot be read closely;
- batch of several actions in one call (each costs a model turn plus a screenshot);
- no screen sizes other than 1280x800.

### 2.2 Seeing apps: browser only

The structured read is the Chromium page map through CDP (`P/pagemap.ts:329-339`: returns '' unless the focused window class matches `chromium`). The `axtree.ts` module is for the owner's Mac through `agent-desktop` (`P/axtree.ts:1-3`, `P/desktop.ts:11`), not for the box. The image has no AT-SPI, dbus or accessibility package (`packages/server/docker/box-display/Dockerfile:9-45`: the package list has no `at-spi2-core`, `dbus-x11` or `python3-pyatspi`). So in lxterminal, pcmanfm, LibreOffice or any other GUI app a Bot reads pixels only and clicks by coordinate. That works for a vision model; it is weak for small-context or weaker-vision models.

### 2.3 Apps in the image

From the Dockerfile (`packages/server/docker/box-display/Dockerfile`): Xvfb, openbox, tint2 (dock), chromium (headed wrapper), x11vnc, x11-xserver-utils, xterm, lxterminal, pcmanfm (file manager), xdotool, scrot, imagemagick, socat, fonts (lines 9-28); LibreOffice Impress, Writer and Calc "nogui" components, poppler-utils, python3-pip, python-pptx, python-docx, openpyxl (lines 33-45); node 20, npm, git, curl, python3, build tools come from the base image (line 2 comment). Dock launchers: Browser, Terminal, Files (`box-term`, `files.desktop`, `terminal.desktop`).

Not in the image: a text editor with a GUI, a clipboard tool (`xclip`, `xsel`, `xdotool` alone cannot set the clipboard), `wmctrl`, `xprop`, `xev`, an office GUI (the LibreOffice packages are `-nogui` components, so Writer and Calc cannot open a window; they are used headless for rendering, `Dockerfile:30-32`), ffmpeg, audio, a PDF viewer, an image viewer. UNVERIFIED: whether `-nogui` components can also draw a window (they are named "nogui", so likely not).

### 2.4 Window and app management

No tool action does it. A Bot can use shell `DISPLAY=:1 xdotool search/windowactivate/windowclose/windowmove/windowsize` (xdotool is installed; `DISPLAY=:1` is set in the image, `Dockerfile:56`; the tool description says GUI programs started from `box_shell` appear on the screen, `P/tool.ts:150`) or keyboard shortcuts of openbox. `look()` already runs `xdotool getactivewindow getwindowclassname getwindowname` (`P/tool.ts:113`). The shell guard `DRIVES_SCREEN` treats `xdotool` in a shell command as a taint-gated call (`P/tools.ts:33,51`). So window control from the shell works but asks after untrusted content, and the model is not told it can do it.

### 2.5 Files, clipboard, transfer

- Read: `box_read_file` reads text, first 5 MB (`P/docker.ts:38,529-533`). `box_view_image` shows png or jpg up to 5 MB (`P/tools.ts:96-113`). `box_list_directory` is `ls -la` (`P/tools.ts:150-156`). No tool reads a PDF or other binary; the Bot can render with `pdftoppm` (poppler is installed) and view the PNG.
- Write and edit: `box_write_file`, `box_edit_file` (surface `box_shell`), atomic tmp-and-mv (`P/docker.ts:535-537`, `P/tools.ts:115-148`). Text only (`content` is a string).
- Box to owner: `deliver` (`P/deliver.ts:64-80`): files or folders from `/home/box` and `/tmp` only, up to 50 paths, symlinks refused, 100 MB per file and 500 MB per call (`P/docker.ts:16`), approval card lists sizes (`P/deliver.ts:49-62`), the browser profile is a private path that is refused (`P/docker.ts:27`).
- Owner to box: the Bot's files folder is mounted at `/home/box/files` (`packages/server/src/plugins/files/index.ts:71`, mount flags at `P/docker.ts:405`); attachments the owner sends are copied to `~/files/.attachments/<id>/` (`P/index.ts:178`, `packages/server/src/plugins/files/attach.ts:35-43`). There is no drag-and-drop from the owner's Mac onto the box screen (the RFB filter drops clipboard text from the owner unless the owner holds control, `P/rfb-filter.ts:61-62`).
- Clipboard: none for the Bot. The owner's noVNC clipboard goes through RFB `ClientCutText`, dropped unless the owner holds control (`P/rfb-filter.ts:51-62`). The Bot cannot copy from or paste into an app except through key chords (`ctrl+c`, `ctrl+v`) inside the app, and cannot read what was copied.

### 2.6 `box_shell` and the other box tools

- Gating: `surface: 'box_shell'`, `autoVet: true`, `outboundWhenTainted: true`, `taintGate` for network and screen-driving commands (`EGRESS`, `DRIVES_SCREEN`), `vault`, and `destructive: isDestructive(command)` (`P/tools.ts:33-34,48-54`). `box_write_file` and `box_edit_file` share the `box_shell` surface (`P/tools.ts:120,135`). `box_read_file`, `box_view_image`, `box_list_directory` have no surface (reads). Every box tool runs through `guarded`, which taints the turn from files the box was exposed to (`P/exposure.ts:9-26`, `P/index.ts:64`).
- User: `who()` returns `-u box` only when the box is "isolated" (image has `box-provision`), else no `-u` (`P/docker.ts:237`; provisioning at `P/docker.ts:424-432`). Isolated means the Bot's shell runs as the unprivileged `box` user (uid 1100), and the screen and Chromium run as `chrome` (uid 1101, home 0700) (`Dockerfile:47-54`). For an old non-isolated image the shell runs as the image's default user; the Dockerfile has no `USER` line (checked: grep for `USER` found none), so that is the base image's default, presumed root. UNVERIFIED for the node base image; real Docker would confirm.
- Timeouts: default 120 s, clamp 1 to 3600 s inside the container with `timeout -k 5` (`P/docker.ts:449-453`). The foreground tool clamps to `SHELL_FG_MAX_SEC` = 570 s (`P/tools.ts:82`, `packages/server/src/tools/types.ts:245-247`: `TOOL_DEADLINE_MS` is 10 min, minus 30 s). Background mode returns a task id and messages the Bot when it ends, default 3600 s (`P/tools.ts:64-81`).
- Output cap: `fmt()` in `box_shell` does not truncate (`P/tools.ts:10`); `util.ts` has `MAX_OUTPUT = 100_000` and `cap()` (`packages/server/src/util.ts:12-14`) which `box_list_directory` and the computer tool use. Whether the loop caps a long tool result: UNVERIFIED (not read).
- Jobs: `job_status`, `job_stop` (`P/jobs.ts:32-69`).

### 2.7 Users, privileges, network

- Container start: `docker run -d --name ... -v home -v chrome -v mounts --memory Ng --cpus 2 --shm-size 512m --init` plus `HARDENING_FLAGS` (`P/docker.ts:405`). `HARDENING_FLAGS` = `--security-opt no-new-privileges --pids-limit 512 --cap-drop NET_RAW --cap-drop SYS_ADMIN --label boathouse.clone=1` (`P/docker.ts:147-149`). Memory default 2 GB (`P/docker.ts:195`).
- No sudo, no root password (`passwd -l root`), no shared group between `box` and `chrome` (`Dockerfile:47-54`). So `apt-get install` from the Bot's shell fails. What the Bot can do: `pip install --user`, `npm` and `corepack` (enabled at `Dockerfile:28`), download binaries into `~/`, build from source, since the network is open.
- Network: no `--network`, `--dns` or firewall flag in the run line (`P/docker.ts:405`), so the default Docker bridge: full outbound access, no published ports. `NET_RAW` is dropped, so no ping or raw sockets. The only network policy is the approval layer: `EGRESS` on shell commands after untrusted content (`P/tools.ts:34,50-51`). UNVERIFIED: whether Apple's backend gives a different network.
- Root from the server exists as a precedent: `docker exec -u root` is used for provisioning, `du` and the dock (`P/docker.ts:430,595,609`). `no-new-privileges` is per container, so a root `docker exec` still works (the precedent shows it).
- Persistence: only `/home/box` and `/home/chrome` are volumes. When a newer image or mount appears, the box "will be rebuilt ... your files in /home/box are kept" (`P/docker.ts:456-457`). Anything installed outside the home would be lost on rebuild.
- Idle: a box stops after 30 min idle (`P/docker.ts:152`); a busy exec keeps it alive.

## 3. Approvals, safety stops, and "Let the Bot decide"

### 3.1 What gates the `computer` tool

- `surface` is `computer` for every action except `screenshot, wait, cursor_position, mouse_move, done` (`P/tool.ts:30,165`).
- `prepare` asks the browser what a click or Enter would do and adds `_sensitive` login, payment or send (`P/tool.ts:167-182`, `P/password.ts:24-33,95-105`). `destructive` is true for all three (`P/tool.ts:183`). If the browser cannot answer while one is live, the verdict fails closed to `send` (`P/password.ts:99,104`). Off a web page (a native window) nothing is classified: `withCdp` returns undefined (`P/password.ts:107-113`), and `tool.ts:166` says so ("a native window is not seen").
- `gateWhenTainted: true` (`P/tool.ts:184`) plus `untrusted: ['computer','agent_desktop']` (`P/index.ts:81`).
- Typed text is redacted in audit, length only (`P/tool.ts:186,220`).
- `probes` are swappable in tests (`P/tool.ts:20-24`).

### 3.2 Taint makes almost every click a card

`computer` is in `snap.untrusted`, so after the first call in a turn, `turn.tainted` is true (`loop.ts:1898-1903,1826`). The next round passes `softTaint = prior` (`loop.ts:1823`). For a `gateWhenTainted` tool, `tainted` is then true (`loop.ts:2051`) and `gateDecision` returns `kind: 'gate', force: true` (`packages/server/src/toolpipeline.ts:27-31`): the card is raised even when "Let the Bot decide" is on, and a standing "Always allow" grant is refused (`grantable = !tainted && ...`, `loop.ts:2084-2085`). The only things that waive taint are the Bot's Skip permissions (`skipOn`, `loop.ts:2056-2060,2091`) and a plugin's `sessionSkip` (`loop.ts:51`, `packages/server/src/plugins/types.ts:144-145`; used by `plugins/missions/index.ts:60` and `plugins/workflows/index.ts:72`). Under Skip, floors still ask: send and payment through `_sensitive` (`packages/server/src/feel.ts:519-520`); login is `destructive`, which also still asks (`loop.ts:2073,2091`).

I derived this from code and did not run it. UNVERIFIED at run time; `docs/autonomy-audit.md:16,77` (row D10) describes the older state ("mode inert; sensitive clicks forced") and does not mention taint on `computer`. A real check: scripted fake-provider turn with two computer calls and `decide: true`, count the cards.

### 3.3 "Let the Bot decide" (docs/autonomy-audit.md)

With `decide` on and nothing forced, the loop logs `approval_skipped{reason:'decide'}` and never calls the gate; the `computer` surface mode is not consulted (`loop.ts:2070-2071`, `docs/autonomy-audit.md:16`). Forced cards still show: destructive, danger list hit, taint (3.2), Ask policy, floors (`toolpipeline.ts:31`). So: a first click on a clean turn is auto-allowed, later clicks in that turn ask because of taint. The Bot's own screen read is what taints.

### 3.4 Owner control, halt and Stop

- `controlFor` (`P/control.ts:17-97,146`): owner holds the screen with `start`; the Bot is blocked (`blocksBot`) while the owner holds it, while a handoff is pending, and for a 10 s grace after hand-back unless a note is left (`P/control.ts:5,46-56,85-89`). The tool checks `blocksBot` before and right before acting, drops screenshots that overlap a take-over via `epoch` (`P/tool.ts:96,201,218`).
- Owner input is filtered server-side (`P/rfb-filter.ts:1-8,61-62`); phones type through `POST /api/agents/:id/display/input`, which refuses typing into a focused password field (`P/display.ts:136-138`).
- Stop: `POST /api/agents/:id/box/stop` closes viewers, ends control, stops the box (`P/index.ts:160-165,175`); `halt` and `haltAgent` only stop `agent_desktop` (`P/index.ts:117-118`). So global Stop does not interrupt a running `computer` or `box_shell` call by itself; cancellation of those comes through the tool signal (`c.signal` in `P/tools.ts:82`) from the loop. UNVERIFIED whether a queued `docker exec xdotool` honours the signal (`display.input` takes no signal, `P/docker-display.ts:133-138`).
- `request_handoff` pauses the Bot until the owner hands back (`P/handoff.ts`, `P/control.ts:99-123`), 30 min timeout.
- Audit: `computer_action` row per acting call (`P/tool.ts:220`); `display_control`, `display_input`, `box_stop`, `box_reset`, `chrome_exfil_blocked` rows (`P/display.ts`, `P/index.ts:159-164`, `P/index.ts:39`).

### 3.5 Per-turn cap and waits

`MAX_ACTIONS_PER_TURN = 60` acting calls (`P/tool.ts:14,211-216`), counted per `TurnState` in a WeakMap; the 61st returns "Action limit reached for this turn; tell the owner what you did and what is left". `wait` max 10 s (`P/tool.ts:15`). Each acting call costs about 0.4 s of settle plus the exec and screenshot round trips, so 60 actions are a few minutes of wall time but 60 model round trips. The cap is a constant; nothing sets it per owner or per Bot. After the cap the Bot has to end the turn; the owner says "continue" or a routine starts another. A tool deadline of 10 min also bounds any single call (`tools/types.ts:245`). The loop also has per-tool-call caps and loop detection ("called ... too many times in one run", `loop.ts:1812-1814`); thresholds UNVERIFIED.

### 3.6 Where the model comes in (agnostic angle)

The `computer` tool is an ordinary function tool with image tool results (`P/index.ts:75-77`). After BC-1 it goes to any model with vision. Other things in this plugin that depend on provider names: none beyond `forProvider` (`P/index.ts:77`). But the design below must not re-introduce a name check: the gates use only `capsOf(model)` fields (`vision`, tool calling, context size; `providers/caps.ts`) and tool results. Cursor and grok are excluded by an explicit id check in BC-1 (BC-1 design item 4); that is the one allowed exception because their CLIs do not prove image pass-through. Everything new here should be on by tool availability and `capsOf(model).vision`, with a text-only fallback for non-vision models (section 5.2).

### 3.7 Password fields: gap

`passwordFocused` is called only in `held()` when the owner holds the screen (`P/tool.ts:141`) and in the phone input route (`P/display.ts:136`). The Bot's own `type` and `key` are not refused on a password field: `prepare` checks only click and Enter or Space gestures (`P/tool.ts:176-181`), and the only text rule is the prompt in `handoff.ts:17` ("Do not type passwords or payment details yourself; ask instead"). A login button click is gated, but a Bot could type a password (it would have to know one; the vault is gated separately). This must be closed before any session grant: add a check in `run()` that refuses `type`, `type_element` and `key` while a password field is focused, for the Bot too (fail closed when the browser answers "password"; for native apps use AT-SPI role, section 5.2).

## 4. Gap table against "full control"

| Need | Today | Verdict |
|---|---|---|
| Use every app, not only the browser | Any X11 app the Bot starts shows on screen; image has terminal, file manager, Chromium; no GUI editor or office | Partly: apps must be installed (no root path) |
| Read any app's interface | Browser page map (CDP) only; others pixels | Gap |
| Act by element or mouse and keyboard | `click_element`/`type_element` for browser; coordinates elsewhere; no hold, no down/up, no modifier click, no zoom | Gap (small) |
| Manage windows, launch apps | Only via shell xdotool (taint-gated) or clicking the dock | Gap |
| Read and write files | Text read 5 MB, text write, ls; no binary read tool | Mostly works |
| Clipboard | None | Gap |
| Move files between owner and box | Box to owner: `deliver` (gated, size limits). Owner to box: `~/files` mount and attachments. No drop onto the screen | Works, one-way each, documented |
| Run commands | `box_shell` as `box`, 570 s foreground, 3600 s background | Works |
| Install software | No sudo, no root path; user-space installs only; open network | Gap |
| Keep going on long tasks | 60 actions per turn, constant; taint makes later clicks ask | Gap |
| Owner watches, takes over, stops | noVNC view, take control, hand-back with note, Stop box, audit | Works; global Stop does not cancel an in-flight `computer` exec (UNVERIFIED) |
| Never type into password fields | Only enforced while owner holds screen | Gap (3.7) |

## 5. Design: full control that keeps the safety stops

All feature code stays in `plugins/computer/` (and the existing `docker/box-display/` image). Core changes: none planned. The generic hooks needed already exist: `forProvider` (with BC-1's `model`), `sessionSkip` (`plugins/types.ts:145`), `waiveCard` (`plugins/types.ts:147`), `settings.fields` (`P/index.ts:116`), `routes`, `halt`, `haltAgent`. If a package finds a hook is missing it must add a generic one first (CLAUDE.md:5-16), noted per package.

### 5.1 Tool actions (changed `computer` tool)

Add, all through `xdotoolArgs` and `toDisplayAction` (`P/docker-display.ts:27-48`, `P/tool.ts:44-70`), with the same integer checks (`P/docker-display.ts:20-24`):

- `key_down` and `key_up` (text = one key name), and `hold_key` (text = key, `duration` seconds up to 10, optionally with a following action; a single `docker exec sh -c` is avoided by chaining `keydown`, `sleep` and `keyup` in one xdotool call: `xdotool keydown K sleep S keyup K`, xdotool supports `sleep`). Always release in a `finally`-like second exec if the first fails.
- `mouse_down` and `mouse_up` (`button`: left, middle, right) at a coordinate, and `left_click_drag` gets an optional `button` and optional `path` (list of up to 20 points).
- Modifier on click and scroll: `text` field on click actions holds modifiers (`ctrl`, `shift`, `alt`, `super`), mapped to `keydown`, click, `keyup` in one xdotool command. Validated with the existing `KEYS` regex.
- `zoom` (read-only, SILENT): `region [x0, y0, x1, y1]`, crop with `convert -crop` from the `scrot` frame at native resolution, output scaled to at most a model-friendly width. Needed by non-Claude vision models with small image budgets. The action is added to `SILENT` (`P/tool.ts:30`).
- `screenshot` gets optional `max_width` (16 to 1280, already supported by `display.screenshot`, `P/docker-display.ts:126`) so a model with a small context can ask for a small frame; the default stays 1280.
- `actions`: an optional array (max 8) of acting steps in one call, executed in order, with one screenshot at the end; each step counts against the cap and is audited, and any step that `blocksBot` or lands on a sensitive element stops the batch. This reduces model round trips; it is optional and can be left to FC-2 if scope is large.
- Fix `scroll_amount` to `integer` in the schema (`P/tool.ts:158`).

New tool `computer_window` (a separate tool so the main schema does not grow for weak models; SILENT for `list`): actions `list` (id, class, title, geometry via `xdotool search --onlyvisible --name ''` plus `getwindowname getwindowgeometry`), `focus`, `close`, `move`, `resize`, `maximize`, `minimize` (xdotool and `wmctrl` if added), and `launch` (`app`: a name from `/usr/share/applications/*.desktop` or `/usr/local/share/boathouse/*.desktop`; run as `box` with `DISPLAY=:1 gtk-launch` or `setsid nohup` of the `Exec=` argv, never a shell string). Surface `computer`; `close` of a window is `destructive` only when its title matches `classifyControl` login/payment/send words (unsaved-work loss is not detected; documented). These all run as `box` (never `chrome`), so the browser profile stays unreachable.

### 5.2 Reading any app (accessibility)

A new in-box script `box-ax` (run as `box`, `DISPLAY=:1`) prints the AT-SPI tree of the focused window as JSON: role, name, value, states, actions, screen bounds. It uses `python3-pyatspi` and `at-spi2-core`, with `dbus-x11` and `QT_ACCESSIBILITY=1`, `GTK_MODULES=gail:atk-bridge` set in `box-env.sh` (`Dockerfile:60`). The server formats it with a new `P/axbox.ts` that reuses `rememberElements`/`elementCenter` from `pagemap.ts` (`P/tool.ts:8`) so the existing `click_element` and `type_element` work on native elements without a schema change; the page map text is simply attached when the focused window is not Chromium (`P/tool.ts:116-119`).

- Safety: native elements get the same classification as `desktop.ts:82-97` (`classifyControl` names, unlabelled button fails closed to `send`), password-text role elements are refused for any typing (this also closes 3.7 for native apps), and every a11y name or value is untrusted text (already in the `computer` taint).
- Model agnostic: the tree is plain text, so a non-vision or small-context model can drive native apps by element; this is the capability gate, not the model name. A model without vision does not get `computer` today (BC-1), so FC-2 also adds a text-only `computer_read` action path: if BC-1's gate is later widened, that needs no change here. For this program `computer` stays gated on `capsOf(model).vision`; the text tree helps vision models with small image budgets. Mark as a decision for the owner whether a non-vision tool-calling model should get a text-only `computer` (a reading-and-acting-by-element subset). I recommend yes, as a later step after FC-2 lands, gated on `capsOf(model).tools` and not `vision`.
- UNVERIFIED: how much of lxterminal, pcmanfm and LibreOffice expose AT-SPI inside Xvfb with no session bus, and whether the AT-SPI bus can be shared between `box` apps. The real-Docker test (section 7) decides this; if coverage is poor the fallback is pixels plus `zoom`.

### 5.3 Files and clipboard

- Image: add `xclip` (also gives `xsel`-style use). Actions `clipboard_read` and `clipboard_write` on the `computer` tool (or a small `computer_clipboard` tool): run as `box`: `DISPLAY=:1 xclip -selection clipboard -o` and `... -i` with the text on stdin (via `exec` `input`, `P/docker.ts:451`), capped at 100 000 characters. `clipboard_read` returns untrusted text (already taint via `computer`). `clipboard_write` has surface `computer`; pasting is then `key ctrl+v` (this avoids the 2000-char `type` cap and 12 ms per char typing, `P/docker-display.ts:13,41`) and is refused when a password field is focused (3.7). Clipboard sync to and from the owner's Mac stays owner-only through noVNC (`P/rfb-filter.ts:61`).
- Binary files: a `box_read_file` that detects non-UTF8 today says so (`requireUtf8`, `P/tools.ts:143`). Add `box_import` (owner to box) as a gated tool is not needed because `~/files` and attachments cover it. What is missing is that the model is not told: add one sentence to `guide` (`P/index.ts:178`) that files the owner attaches are in `~/files/.attachments/<id>/`.
- Box to owner stays `deliver`. For files the Bot makes with GUI apps, the end-of-turn scan already offers them (`P/index.ts:180-194`).

### 5.4 Installing software (root only through the server)

New tool `box_install` in `P/install.ts`, surface `box_shell`, `destructive: () => true` (always a card; a package install runs maintainer scripts as root), `outboundWhenTainted: true`. Input: `packages` (array, max 10, each matching `^[a-z0-9][a-z0-9+.-]{1,60}$`, no version or repo syntax), `reason`. The server, not the Bot, runs one argv with no shell:

`docker exec -u root <box> apt-get install -y --no-install-recommends -- <pkgs>` (after a first `apt-get update` with a 10-minute backstop through the existing `run`, `P/docker.ts:430` is the precedent for `-u root` and `killAfterMs`).

Rules:
- Never `sudo` in the box (none exists, `Dockerfile:49`); `no-new-privileges` and the dropped capabilities stay as they are (`P/docker.ts:147-149`). The root exec is a separate process started by the server; the Bot's shell gains no privilege.
- Debian archive only: no `apt-key`, no new sources, no `.deb` URLs, no `pip`/`npm` as root. A deny list refuses `sudo`, `doas`, `pkexec`, `polkitd`, `docker.io`, `openssh-server`, `su` and similar. The card lists package names and sizes (`apt-get -s` dry run first, parse "Inst" lines).
- Persistence: record installed names in the box's prefs (`boxPrefs`, `P/boxes.ts`, collection `computer_boxes`, `P/index.ts:86`) and reinstall them in the same provisioning step that runs on each box start (`P/docker.ts:424-432`) so a rebuild keeps them. Reset clears the list with the disk (`P/exposure.ts:28-35` pattern).
- Audit row `box_install` with names and exit code; output capped with `cap()`. Apple backend: `exec -u root` already works there (`P/docker.ts:430` runs on both; `backend.prepare` translates args, `P/backend.ts:75-98`); apt over its network UNVERIFIED.
- For software that is not in Debian, the Bot keeps the user-space route (`pip --user`, `npm`, binaries in `~/bin`).
- Checks: package name fails closed on anything that is not a plain name; the apt call has `DEBIAN_FRONTEND=noninteractive` set with `env`, not a shell string.

### 5.5 Session grant ("let it drive this Bot for N minutes or until done")

Use the existing `sessionSkip(ctx, t)` hook (`plugins/types.ts:144-145`) in the computer manifest. It makes the chat run under Skip rules for that Bot: taint is waived and the card is skipped, while floors still ask (send and payment: `feel.ts:519-520`) and `destructive` calls still ask (login through `_sensitive` is `destructive`, `P/tool.ts:183`; `loop.ts:2073,2091`).

- State: `P/grant.ts`, an in-memory map `agentId -> { until: number, scope: 'computer' | 'computer+shell', openedBy: 'owner' }`, plus the turn it was opened in; persisted in `boxPrefs` only as an audit note (a restart drops it, like `control.ts` does, `P/control.ts:13-16`).
- Opening: owner only, never the Bot. A route `POST /api/agents/:id/computer/grant {minutes: 5|15|30|60, scope}` behind `denyNonOwner` (`P/index.ts:174-175` pattern), plus an option on the existing `computer` approval card ("Approve and let it drive for 15 minutes") that calls the same function. A select with fixed options, not free text (CLAUDE.md UI rule). Desktop UI is a separate small change (a select on the Screen panel); the server route works without it.
- Ending: expiry; the `done` action passing its evidence check (`P/tool.ts:223-228`) ends it ("until done"); owner `take control`, `request_handoff`, Stop box, Bot reset or delete; any denial of a sensitive card. `halt`/`haltAgent` (`P/index.ts:117-118`) are extended to clear it.
- Still asks inside a grant: login, payment, send (browser DOM classification, `P/tool.ts:167-183`; native elements through 5.2), `box_install`, `deliver`, any `box_shell` command that `isDestructive` or egresses after untrusted content, vault use, password fields (refused outright, 3.7).
- Never covers: the owner's real Mac (`agent_desktop` keeps its own gate, `P/desktop.ts:11`), other plugins, other Bots.
- Audit: `computer_grant` start and end rows with minutes, scope and end reason; each action keeps its `computer_action` row (`P/tool.ts:220`). Skipped cards are already logged as `approval_skipped` (`loop.ts:2093`).
- Model agnostic: the grant has no model condition. The model only has to be able to call the tool.
- Taint stays visible: the grant waives the card, not the taint flag; `gateWhenTainted` for tools in other plugins (for example `web_fetch`, `gmail_send`) still asks (their own `outbound` gate, `loop.ts:2051`). Hence a screen-reading Bot with a grant still cannot send data out through a tainted outbound call without a card.

### 5.6 Action cap

Replace the constant (`P/tool.ts:14`) with a function: `cap = clamp(setting, 60, 1000)`, where the setting is a plugin select in `settings.fields` (`P/index.ts:116`, field kind `select` as in `plugins/boathouse-browser/index.ts:43`; read with `ctx.settings.pluginSetting('computer', key)` like `P/desktop.ts:118`): options 60 (default), 150, 300, 600. The hard ceiling 1000 is a constant in code so no setting can lift it. Under an active grant (5.5) the cap is the larger of the setting and 300, because per-action cards are not slowing the Bot. The cap message names how to raise it. `MAX_ACTIONS_PER_TURN` stays exported (`P/desktop.ts:9` imports it) as the default. A separate time-based limit comes from the grant's minutes.

### 5.7 Image changes (`packages/server/docker/box-display/`)

Add packages (Dockerfile first RUN, `Dockerfile:9-28`): `xclip`, `wmctrl`, `x11-utils` (xprop, xwininfo), `at-spi2-core`, `dbus-x11`, `python3-pyatspi`, `mousepad` (GUI text editor), `evince` or `zathura` (PDF viewer; pick the lighter one), `eog` or `feh` (image viewer), `libreoffice-writer`, `libreoffice-calc`, `libreoffice-impress` plus `libreoffice-gtk3` instead of the `-nogui` parts if the owner wants GUI office (about +300 MB; owner call, listed in section 8), `file-roller` or `unzip zip p7zip-full`, `jq`, `ripgrep`, `less`. Scripts: `box-ax` and a `box-launch` helper, copied like the others (`Dockerfile:57,66`); `box-env.sh` gets the accessibility variables (`Dockerfile:60`). Image tag moves `boathouse-box-display:2` to `:3` (`P/docker.ts:`, `DISPLAY_BOX_IMAGE`; `Dockerfile:1` comment); `image-pin.test.ts` shows the pin is tested. Existing Bots rebuild with files kept (`P/docker.ts:456-457`). No change to the `box`/`chrome` split, no sudo, no setuid, no new capability, no published port.

## 6. Packages (each can land alone)

Order is a suggestion; FC-1 and FC-2 are independent, FC-3 needs FC-1's password check, FC-4 needs FC-3 only for the cap's "under a grant" rule (it works alone with a setting).

### FC-1: Input and window control, plus the password refusal (no image change except xclip optional)

Goal: close the input gaps and 3.7.
Files:
- `packages/server/src/slots.ts` (the `DisplayAction` union at about lines 31-36: add `keydown`, `keyup`, `hold`, `mousedown`, `mouseup`, `zoom`) and `P/sandbox.ts` re-export;
- `P/docker-display.ts` (`xdotoolArgs`, plus a `zoom` path in `screenshot`);
- `P/tool.ts` (`ACTIONS`, `toDisplayAction`, schema `scroll_amount` integer, `SILENT`, `label`, the password refusal in `run()`);
- new `P/windows.ts` (the `computer_window` tool) and its entry in `P/index.ts:74,77` (in the vision list only; in `forProvider` it follows `offersScreen`, BC-1);
- `P/display.ts` unchanged.
Tests (existing fakes):
- `P/docker-display.test.ts`: argv for each new action (pure `xdotoolArgs`), bad keys and coordinates throw before any exec (pattern at its line 36).
- `P/computer-tool.test.ts` (fake sandbox via `useSandbox`, `P/computer-tool.test.ts:35`): each new action calls `display.input` with the right `DisplayAction`; `zoom` is SILENT and attaches an image; a type into a focused password field is refused for the Bot (set `probes.password` true, `P/tool.ts:20-24`), including with `control.active` false; `hold_key` releases on failure; window `list/focus/close` build the expected argv; sensitive window titles are destructive.
- `BOATHOUSE_FAKE_PROVIDER` e2e path: a scripted fake-model call (`providers/fake.ts:13`, JSON `{match, tool, input}`) to `computer` with `key_down` in a scoped spec `packages/desktop/e2e/pr/fc-1-input.spec.ts` (CLAUDE.md:28-30).
- Model agnostic: a test that the tool list for an openai vision model and a local vision model both contain `computer_window` (BC-1's `forProvider` tests, `computer-tool.test.ts:145-155`, extended), and one without vision does not.

### FC-2: Read any app (AT-SPI) and the clipboard (image change)

Goal: structured reading of native apps, clipboard read and write.
Files: `packages/server/docker/box-display/Dockerfile` (packages, tag to 3), new `box-ax`, `box-env.sh`; `P/axbox.ts` (parse and format, reuse `rememberElements`/`elementCenter`); `P/tool.ts` (`look()` attaches the native map when the window is not Chromium, `P/tool.ts:116-119`); new `clipboard_read` and `clipboard_write` actions; `P/docker.ts` (`DISPLAY_BOX_IMAGE`); `P/index.ts` `guide` sentence for attachments.
Tests:
- `P/axbox.test.ts`: pure parse and format from fixture JSON (like `axtree.test.ts` for `agent-desktop`, 283 lines), password role is flagged, unlabelled button fails closed, long names clipped.
- `P/computer-tool.test.ts`: fake sandbox `exec` returns the fixture JSON for `box-ax`; `click_element [n]` clicks the element center; clipboard write then read round trip through the fake; a 100 001-character write is refused; clipboard write while a password field is focused is refused.
- `P/image-pin.test.ts` updated for the tag.
- Real Docker, gated by `BOATHOUSE_DOCKER_TESTS` (pattern: `P/docker.integration.test.ts:15`, `P/isolation.docker.test.ts:15`): start the box, open `lxterminal` and `pcmanfm` as `box`, call `box-ax`, assert both windows appear with roles and bounds; `xclip` write as `box`, read back; and the isolation check that `box` still cannot read `/home/chrome`.

### FC-3: Root installs through the server, and the session grant

Goal: `box_install` and the "drive for N minutes" grant.
Files: new `P/install.ts`, `P/grant.ts`; `P/index.ts` (tools list, `sessionSkip`, `routes` for the grant, `halt`/`haltAgent` clear it); `P/docker.ts` (add a `Sandbox` method `execRoot(agentId, argv)` that runs `docker exec -u root` with an argv and a backstop; keep it out of `exec` so a Bot command can never reach it; extend `Sandbox` in `packages/server/src/slots.ts` with an optional `installPackages?`); `P/boxes.ts` (record installed names, reinstall at start); desktop: a select on the Screen panel for the grant (`packages/desktop`, not designed here).
Tests:
- `P/install.test.ts` (FakeBox pattern, `testutil.ts:71`): names are validated; deny list; argv is an array with `--`, no shell string; a card is always raised (destructive); a tainted turn also asks; install list is stored and re-applied on a new fake start; reset clears it.
- `P/grant.test.ts`: grant opens only for the owner principal (use `denyNonOwner` test pattern from `display.test.ts`); expiry with an injected clock (like `Control.now`, `P/control.ts:18`); ends on `done` evidence, take control, handoff, Stop; sensitive click still raises a card inside a grant (`probes.targetKind` returns `payment`, `P/tool.ts:20-24`); tainted turn with a grant skips the computer card but a tainted `web_fetch`-style outbound tool still asks; `sessionSkip` returns false for another Bot.
- Loop-level with `FakeClaude` (`testutil.ts:22`): two computer calls in one turn with `decide: true` raise a card for the second without a grant (this proves 3.2) and none with a grant.
- Real Docker (`BOATHOUSE_DOCKER_TESTS`): `box_install` of one tiny package (`jq` if not in the image, else `tree`) works as root exec while `sudo` is absent, `su -` fails for `box`, `no-new-privileges` is still set (`docker inspect` HostConfig.SecurityOpt), installed package is runnable by `box` and survives `stop`/`start`; a setuid binary run as `box` does not gain root.

### FC-4: Higher, owner-set action cap, and long-run behaviour

Goal: let long tasks continue without lifting safety.
Files: `P/tool.ts` (`MAX_ACTIONS_PER_TURN` to a function of the plugin setting and an active grant, `P/tool.ts:14,211-216`), `P/index.ts` (`settings.fields` select), `P/desktop.ts:9` (import stays valid), message text.
Tests: `P/computer-tool.test.ts`: default stays 60; setting 150 allows 150 and refuses the 151st; the 1000 ceiling holds for any value; a grant raises to at least 300; `agent_desktop` still uses the old constant (`P/desktop.test.ts`). A scripted fake-model run (`BOATHOUSE_FAKE_SCRIPT`) of 70 acting calls passes with the setting at 150.

## 7. Test plan summary (existing fakes first, one real-Docker file)

- Unit (fast, no Docker): `docker-display.test.ts`, `computer-tool.test.ts`, new `axbox.test.ts`, `install.test.ts`, `grant.test.ts`. They use the fake sandbox (`useSandbox`, `P/sandbox.ts:14`), `FakeBox` (`packages/server/src/testutil.ts:71`), `FakeClaude` (`testutil.ts:22`) and swappable `probes` (`P/tool.ts:20-24`).
- Fake provider e2e: `BOATHOUSE_FAKE_PROVIDER=1` with `BOATHOUSE_FAKE_SCRIPT` (`providers/fake.ts:13-15`) scripts the tool calls; sealed mode refuses to run Docker (`P/backend.ts:42,59`), so these specs check only the loop-to-tool path and cards.
- Real Docker: one new file `P/fullcontrol.docker.test.ts`, skipped unless `BOATHOUSE_DOCKER_TESTS` is set (as `docker.integration.test.ts:15` and `isolation.docker.test.ts:15`). It checks: GUI apps open as `box` and show up in `xdotool search`; `box-ax` finds their elements; xdotool `keydown/keyup`, `mousedown/mouseup` and `zoom` work on the real screen; xclip round trip; root `apt-get install` through the server succeeds while the Bot's shell has no root and no sudo; hardening flags are still on the container; the isolation test still passes (box cannot read the browser profile).
- Model-agnostic tests: tool lists asserted from `capsOf(model)` for an OpenAI vision id, a local vision id, a local non-vision id, a Claude id, cursor and grok, so no new code can key on a provider name. A grep test (like `toolrefs.test.ts`) that none of the new files compare against a provider string other than the one allowed BC-1 exclusion.
- Per CLAUDE.md:28-30 each package adds `packages/desktop/e2e/pr/<slug>.spec.ts` and runs `pnpm typecheck && pnpm test:scoped`, never the full suite.

## 8. Risks and owner calls

- Image size and build time grow (a few hundred MB if GUI LibreOffice is added). Owner call: GUI LibreOffice yes or no.
- AT-SPI coverage in Xvfb is uncertain (5.2); pixels plus `zoom` remain the fallback.
- A session grant widens what a Bot does unattended for N minutes. Mitigations: owner-only open, fixed minute options, floors and login still ask, password refusal, takes-over and Stop end it, audit rows. It does not make prompt injection impossible: a hostile page can steer clicks that are not classified as login, payment or send. Native apps have no DOM facts, so classification there rests on names (5.2).
- `box_install` runs Debian maintainer scripts as root inside the container. Contained by the container hardening, but root in the box can read the `chrome` home (root can read any file). Mitigation: the install is a server-side argv with validated names, always a card, never reachable from the Bot's shell; keep the real-Docker test that the Bot's shell still cannot read the profile after an install.
- Cancellation: `display.input` takes no abort signal (`P/docker-display.ts:133`); global Stop may let one more xdotool call finish. Small, but worth passing a signal in FC-1.
- Decision for the owner: whether a tool-calling non-vision model should get a text-only `computer` (reading by AT-SPI and page map, acting by element). It fits "gated on what the model can do" but changes BC-1's rule; I recommend a follow-up after FC-2, gated on tool calling.

## 9. UNVERIFIED list

- Default user of the plain `node:20-bookworm` image when the box is not isolated (assumed root).
- Whether the loop caps a long `box_shell` result.
- Whether `docker exec xdotool` calls honour a Stop signal.
- Run-time card counts under `decide` with taint (derived from code, 3.2).
- Whether GUI apps in the box expose AT-SPI without extra setup, and whether the LibreOffice `-nogui` components can open a window.
- Whether cursor or grok CLIs pass MCP images to their model (BC-1 keeps them out).
- Whether the Apple container backend has the same network and `exec -u root` behaviour for apt.
- Loop per-tool-call cap thresholds (`loop.ts:1812-1814`).
