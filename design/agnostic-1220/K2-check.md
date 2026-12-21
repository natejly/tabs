# K2 adversarial check of 4-full-control.md and 5-any-model-driving.md

Checkout: `/Users/natejly/Desktop/personal-agent/wt.noindex/int-base-1220` (origin/build f1961cda9). All paths below are relative to it. `P/` = `packages/server/src/plugins/computer/`, `S/` = `packages/server/src/`. Read-only; no app, server or test was run. BC-1 is treated as landing (spec read at `audit-1219/qa/fix-BC-1.md`).

## 0. Verdict in five lines

1. Report 4 gets the inventory right (actions, image, hardening, taint). It gets the grant safety model WRONG: it says a `sessionSkip` grant still asks for login, destructive shell commands and other plugins. It does not (section 3, items W1 to W3).
2. Report 5 has a sound mechanism (argv-only a11y exec, separate buses, stdin for text). Its `'none'` mode can never fire, and its "cursor and grok qualify" step reverses a BC-1 decision without saying so (W4, W5).
3. Both reports propose helpers "never a shell string" but the only exec the plugin has takes a shell string (`P/docker.ts:447`). A new argv exec is needed and neither names it (M1).
4. On the Apple container backend `no-new-privileges` and `--pids-limit` are dropped (`P/backend.ts:75-77`), so the root `box_install` in Report 4 loses the control that makes it safe (M2).
5. No proposal needs a published port, and every real-Docker test is gated. The core-file rule is respected except for two over-specific names added to `S/slots.ts` (section 4).

## 1. Report 4: the 20 claims that matter

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| 1 | `ACTIONS` list incl. `middle_click`, `triple_click`, `cursor_position`, `mouse_move` already exist | CONFIRMED | `P/tool.ts:28` |
| 2 | click/drag/type/key/scroll map to xdotool argv; type 1-2000 chars; key names `^[A-Za-z0-9_+\- ]{1,100}$`; scroll repeat 1-50 | CONFIRMED | `P/docker-display.ts:10,13,27-48` |
| 3 | `scroll_amount` is `number` in the schema but `int()` rejects non-integers | CONFIRMED | `P/tool.ts:158`, `P/docker-display.ts:20-23,46` |
| 4 | Screen fixed at 1280x800 | CONFIRMED | `P/docker-display.ts:8`; `packages/server/docker/box-display/box-display` (`Xvfb :1 -screen 0 1280x800x24`) |
| 5 | Page map is Chromium only; no AT-SPI, dbus or wmctrl/xclip in the image | CONFIRMED | `P/pagemap.ts:329-331`; `packages/server/docker/box-display/Dockerfile:9-45` |
| 6 | LibreOffice packages are `-nogui` | CONFIRMED | `Dockerfile:34-36` |
| 7 | `HARDENING_FLAGS` = no-new-privileges, pids 512, drop NET_RAW and SYS_ADMIN, label; run line has no `--network`/port flag | CONFIRMED (cite is off by one: the array is lines 146-148) | `P/docker.ts:146-148,405` |
| 8 | No sudo, `passwd -l root`, `box` and `chrome` share no group; `docker exec -u root` is used by the server | CONFIRMED | `Dockerfile:52-54`; `P/docker.ts:430,595,609`; `P/image-pin.test.ts` asserts `!/sudo|usermod|addgroup|adduser/` |
| 9 | Computer taints the turn, `gateWhenTainted` makes later calls force a card even under "Let the Bot decide", no "always allow" | CONFIRMED (read from code; not run) | `P/index.ts:81`, `P/tool.ts:184`, `S/loop.ts:1823,1898-1903,2051`, `S/toolpipeline.ts:27-31`, `S/loop.ts:2084-2085` |
| 10 | `sessionSkip(ctx, t)` exists and missions/workflows use it | CONFIRMED | `S/plugins/types.ts:144-145`, `S/plugins/missions/index.ts:60`, `S/plugins/workflows/index.ts:72` |
| 11 | Under Skip "floors still ask: send/payment through `_sensitive`; login is `destructive` and also still asks" (3.2, 5.5) | WRONG | Skip waives destructive and force: `S/approvals.ts:412-419` ("force/strict (Ask, destructive, danger list) are waived too"). Floors are only vault, send, payment: `S/feel.ts:517-520` (`sens === 'payment' \|\| 'send'`; `login` is not returned). `S/loop.ts:2091` passes `skip: skipOf(...)` to the gate, so a login click under a grant is auto-approved and only audited as `approval_skipped` |
| 12 | A grant "never covers other plugins, other Bots"; box_shell destructive/egress and `deliver`, `box_install` "still ask inside a grant" (5.5) | WRONG | `skipOf` is chat-wide, not tool-wide: `S/loop.ts:51`, `S/approvals.ts:409`. Every tool in that chat runs under Skip rules. `isDestructive` shell commands, `box_install` (`destructive: () => true`) and `deliver` (no floor) are waived per item 11. Only kernel floors remain (vault, send, payment, `S/loop.ts:2012`) |
| 13 | `sessionSkip` can be keyed by Bot (`agentId -> {until...}`) | WRONG as designed | Hook gets `t: Target` with `t.mSessionId` (`S/plugins/types.ts:145`, `S/plugins/missions/index.ts:60` uses `mSessionId`). `skipSource` is always true (`S/feel.ts:510`), so an agent-keyed grant also covers routines and heartbeats of that Bot for N minutes. Key it by chat session |
| 14 | The Bot can type into a password field; the refusal exists only while the owner holds the screen (3.7) | CONFIRMED and understated | `P/tool.ts:141,262` only fire when `control.active(id)`, and `blocksBot` already refuses every Bot action then (`P/control.ts:85-88`, `P/tool.ts:201`). So the Bot password check is effectively cosmetic. Typing is not a click and not a gesture (`P/tool.ts:176-181`, `P/password.ts:36-42`). Partial mitigation the report missed: a click into a password input is already `login` because the facts text includes `type=password` (`P/password.ts:12,66`), so the usual path needs a card; Tab or autofocus does not |
| 15 | 60 acting calls per turn, counter per `TurnState`; `agent_desktop` imports the constant | CONFIRMED | `P/tool.ts:14,35,211-216`; `P/desktop.ts:9,193` |
| 16 | Global Stop (`halt`/`haltAgent`) only stops `agent_desktop` | CONFIRMED | `P/index.ts:117-118` |
| 17 | Owner RFB input and clipboard dropped unless owner holds control; phone route refuses typing into a password field | CONFIRMED | `P/rfb-filter.ts:61-62`; `P/display.ts:136-138` (it refuses `type` and `key`, the Bot path refuses neither) |
| 18 | `exec` timeouts, `SHELL_FG_MAX_SEC` 570, rebuild notice keeps `/home/box`; READ_MAX 5 MB | CONFIRMED | `P/docker.ts:38,447-457`; `S/tools/types.ts:245-247` |
| 19 | `box_shell` is taint-gated for `EGRESS` and `DRIVES_SCREEN` shell commands | CONFIRMED | `P/tools.ts:33-34,48-54` |
| 20 | Image tag `boathouse-box-display:2`; real-Docker tests use `BOATHOUSE_DOCKER_TESTS` skip | CONFIRMED | `P/docker.integration.test.ts:15`, `P/isolation.docker.test.ts:15`, `Dockerfile:1`; `P/apple-container.test.ts:34` |

Other Report 4 statements checked and fine: `axtree.ts` is the owner's Mac (`P/axtree.ts:1-3`); `cap()` at `S/util.ts:12-14`; `DisplayAction` union at `S/slots.ts:31-36`; `pluginSetting` pattern at `P/desktop.ts:118`.

UNVERIFIABLE (needs a run): the node base image default user, whether `-nogui` parts can draw, and Stop cancelling an in-flight xdotool exec. The report already marks these.

## 2. Report 5: the 20 claims that matter

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| 1 | `look()` runs `xdotool getactivewindow ...`; page map only when class matches chromium | CONFIRMED | `P/tool.ts:113,116,119`; `P/pagemap.ts:329-331` |
| 2 | Page map keeps only `ROLES`/`TAGS`/clickable elements, drops hidden/offscreen/occluded, redacts, 8000-token cap | CONFIRMED | `P/pagemap.ts:5-9,214-221,224-227,239-240` |
| 3 | Lines are `[n] role "name" "value" [x,y,w,h]` | CONFIRMED | `P/pagemap.ts:103-104` |
| 4 | Element numbers are per-Bot centers, replaced every look; no stale check | CONFIRMED | `P/pagemap.ts:93-97,333-337`; `P/tool.ts:169-173,203-208` (note: card and run use the same coordinate, so approval matches action) |
| 5 | `click_element` is an xdotool click at the center, no focus/press/set-value | CONFIRMED | `P/tool.ts:249-253` |
| 6 | Wire replaces images with `IMAGE_NOTE` for a non-vision model | CONFIRMED | `S/providers/wire.ts:82,95,106` |
| 7 | `done` check needs evidence in URL/title/dialog/map text | CONFIRMED | `P/feedback.ts:66-70` |
| 8 | `shot()` attaches an image on every look; `Screenshot attached` text | CONFIRMED | `P/tool.ts:92-107,243-247` |
| 9 | Image has no at-spi2-core, dbus, python3-gi; repo search finds no dbus/at-spi | CONFIRMED | `Dockerfile:9-45` (own grep of `docker/box-display` and `S/` found none) |
| 10 | Screen and Chromium run as `chrome`, Bot GUI apps as `box`, `box-term-listen` starts lxterminal/pcmanfm as `box` | CONFIRMED | `P/docker-display.ts:63,73`; `docker/box-display/box-term-listen`; `docker/box-display/box-cdp-broker:11` |
| 11 | Two users means two buses; a shared bus would let the Bot's shell read the browser | CONFIRMED in principle, INCOMPLETE | Xvfb runs with `-ac` and x11vnc has no password (`docker/box-display/box-display`); `P/tools.ts:31-32` comment says the display has no auth. The `box` shell can already screenshot, type into and read the clipboard of the `chrome` windows. The two-bus split protects the accessibility text only. State that honestly |
| 12 | `--force-renderer-accessibility` belongs in `box-cdp-broker:11`; box-browser passes no args | CONFIRMED | `docker/box-display/box-cdp-broker:11`; `docker/box-display/box-browser` (`box-cdp-broker "$@"`); `P/browser.ts:42` (`box-browser` with no args). `P/image-pin.test.ts` asserts the broker keeps `--remote-debugging-pipe` and no port flags, so the flag does not break it |
| 13 | `SandboxDisplay` at `slots.ts:41-49`; new optional `a11y` member would be "generic plumbing" | PARTLY WRONG | The slot is generic, the name is not. See section 4 (F2). The shape of the exec (`run(['exec', ...who, name, ...ENV, ...])`) matches `P/docker-display.ts:136` |
| 14 | Text goes to stdin via `RunOpts.input`, never argv | CONFIRMED | `S/slots.ts:27-28` (`input` "keeps bytes out of argv"); `P/docker.ts:447-452` |
| 15 | `capsOf(model).tools` is a usable gate, so a `'none'` mode exists for tool-less models | WRONG | `tools: true` is hard-coded in every `base()` row (`S/providers/caps.ts:60-72`); `resolve()` copies `...b` and overrides only contextWindow, vision, reasoning, price (`S/providers/caps.ts:94-101`). The comment "no code gates on it yet" at line ~19 belongs to `parallelTools`, not `tools`. The `'none'` branch and its "override tools:false" test are unreachable. Either add a `tools` override in the registry first (a generic core change) or drop `'none'` |
| 16 | Cursor and grok are `vision:false, tools:true` | CONFIRMED | `S/providers/caps.ts:62-63` (report cites 63-64; the claude rows are 60-61, not 61-62) |
| 17 | Tree mode lets cursor and grok get `computer` "through capability, no name special-case" | CONFIRMED as arithmetic, but it silently reverses BC-1 | BC-1 design item 4 keeps cursor and grok out by name (`audit-1219/qa/fix-BC-1.md`). Report 5 flags a "decision for the main session" but section 1 and the test table (`cursor:auto` tree) already assume yes. It must be an explicit owner call |
| 18 | `toolrefs.test.ts` guide check and the loop image notice cover tree mode | PARTLY WRONG | The loop notice at `S/loop.ts:52,1314-1316` fires only when the owner sent an image. It says nothing about tool-result images. Tree mode needs its own wording in the tool description (the report does propose that, but should not cite the loop notice as covering it) |
| 19 | `forProvider` can return a mode-specific `ToolDef` closure | CONFIRMED (needed, not stated) | `ToolCtx` has no model field (`S/tools/types.ts:52-80`), so `run()` cannot learn the mode except through a closure over `computerFor(mode)`. This works, but the snapshot cache key must include the model (BC-1 already notes it) |
| 20 | Feedback signature can be a tree hash in tree mode; `elementLines` strips `[n]` | CONFIRMED | `P/feedback.ts:8,16,19,36`. Note `checkDone` can be satisfied by quoting any map line (`P/feedback.ts:69-70`); with the new `·` text lines in `readable` mode, a hostile page can print its own evidence text and pass `done`. Acceptable, but say so |

Other Report 5 statements checked and fine: `docker-display.ts:85` socat CDP pipe; `password.ts:20,25,36-42,70,99,119-124`; `held()` `tool.ts:138-144`; `image-pin.test.ts` would need its package list and tag updated (it already forbids `sudo`, `EXPOSE`, pinned apt versions).

UNVERIFIABLE (needs a real image): AT-SPI role names, whether Chromium needs `IsEnabled`, VTE text, Apple backend behaviour. The report marks all of them.

## 3. Wrong or unsafe facts, with the correct fact

- W1 (R4 3.2, 5.5). Login is not protected under a `sessionSkip` grant. Correct: `_sensitive === 'login'` only sets `destructive`; Skip waives destructive (`S/approvals.ts:412-417`); the Skip floor list is vault, send, payment (`S/feel.ts:517-520`). This is the owner's rule "never skip login, payment and send confirmations": payment and send hold, login does not.
- W2 (R4 5.5). A grant covers every tool in the chat, not only `computer` (`S/loop.ts:51`). So `box_shell` destructive commands, `box_install`, `deliver` and gated outbound tools are all waived, except kernel floors. Whether a tainted EGRESS shell command still asks under Skip is UNVERIFIED: the comment at `P/tools.ts:48` says "Skip does not waive", but `S/approvals.ts:417` only keeps floors, and `box_shell` is not in the static `snap.outbound` set used by `kFloorOf` (`S/loop.ts:2012`).
- W3 (R4 5.5). Agent-keyed grant leaks to routines and heartbeats (see item 13).
- W4 (R5 5.2). `'none'` unreachable (item 15).
- W5 (R5 5.2). Re-including cursor and grok reverses BC-1 (item 17).

## 4. Proposal checks the brief asked for

**Feature code in core files.** `loop.ts`, `http.ts`, `db.ts`, `prompt.ts`, `snapshot.ts`: neither report edits them. Two over-specific additions to `S/slots.ts` (a core slot-types file): R4 `Sandbox.installPackages?` (apt is a feature, F1) and R5 `SandboxDisplay.a11y?` (F2). Replace both with one generic member, for example `execArgv(agentId, argv: string[], o: { as?: 'screen' | 'root'; input?: string; timeoutSec?: number; signal?: AbortSignal })`, and keep apt and a11y logic in the plugin. R4's new `DisplayAction` kinds (`keydown`, `hold`, `zoom`, ...) are generic display input and fine. R4's "option on the existing approval card to start a grant" needs a card-action hook that does not exist in `present()` (`P/tool.ts:190` returns title and fields only); UNVERIFIED how to add it without touching `approvals.ts`; use the settings route plus a UI select instead.

**Weakening container hardening.**
- R4 `box_install` as root: on Docker the flags stay (`P/docker.ts:146-148`). On Apple containers `--security-opt` and `--pids-limit` are removed (`P/backend.ts:75-77`), so there is no `no-new-privileges` there. A package that ships a setuid binary then gives the `box` user a path to root, and root can read `/home/chrome` (the browser profile). R4's deny list names only a few binaries. Fix: refuse `box_install` when the backend dropped no-new-privileges, or allow only a fixed list of package names, and after install run a check that lists new setuid files and refuses/removes them.
- R4 `xclip` in the image: because the X server has no auth (`docker/box-display/box-display`), the Bot's shell could then read whatever Chromium copied, including copied secrets. `clipboard_read` should pass `redactSecrets` (as the page map does, `P/pagemap.ts:1,224`) and the report should state the leak.
- R4 apt reinstall "in the provisioning step" would put package names into the root `sh -c` string `PROVISION` (`P/docker.ts:424`). Use a separate argv exec instead.
- R5 adds dbus, at-spi, python3-gi: no new capability or user. A python script run by `box` that imports Atspi can drive `box`'s own GUI apps without going through the `computer` gates, and `DRIVES_SCREEN` (`P/tools.ts:33`) will not match it. Only `box` apps are reachable, so the risk is small; add `Atspi|pyatspi|gi.repository` to the taint gate regex anyway.

**Typing into password fields or skipping login/payment/send confirmations.**
- R4 3.7 correctly asks for a Bot-side refusal. The design must make it a hard refusal in `run()` (not a card), for `type`, `type_element`, `key` with printable text, `clipboard_write` then paste, and the new `hold_key`/`key_down`. `passwordFocused` fails open when the browser cannot answer (`P/password.ts:123`); a Bot-side check must fail closed when a browser is live.
- Under a grant (R4 5.5) login is waived (W1). Required: refuse `_sensitive === 'login'` inside `run()` while a grant is active (the Bot must ask the owner or call `request_handoff`), because `denyTool` has no input (`S/plugins/types.ts:142`) and `risk.floors` is per tool name (`S/toolpipeline.ts:209`).
- R5 section 7 says a `password text` element "forces the approval card". Under Skip, as in item 11, it will not. Same fix.
- R5 `set_text` into a native field and R4 `clipboard_write` plus `ctrl+v` both bypass the typed-text redaction in the card. `auditRedact: ['text']` (`P/tool.ts:186`) must also cover the new `text`-bearing fields.

**Shell interpolation of model text.**
- R4 clipboard: text on stdin, command constant: fine.
- R4 `computer_window launch`, `focus`, `close`, `list --name` and `hold_key`: stated "argv only", but the plugin's only exec is `bash -lc <string>` (`P/docker.ts:447`, `S/slots.ts` `Sandbox.exec(agentId, command: string)`). Without a new argv exec these will be built by string concatenation (see M1). `box_install` uses `docker exec -u root` through `run([...])` argv, which is fine.
- R5 `a11y()` builds argv for `docker exec` and sends `set_text` text on stdin: fine. Model-supplied `--name`/`--role` must use `--name=VALUE` form or follow `--`, otherwise a value starting with `--` is parsed as a flag.
- R4 `zoom`: region integers only, reuse `int()` (`P/docker-display.ts:20`); the existing screenshot `sh -c` takes width as `$1` (`P/docker-display.ts:128`), so extend the same pattern.

**Published host ports.** None proposed. AT-SPI and dbus use unix sockets; all exec goes through `docker`/`container exec`. Consistent with `P/image-pin.test.ts` (`!/EXPOSE/`).

**Tests needing real Docker or a real model without a gate.** R4 uses `BOATHOUSE_DOCKER_TESTS` (FC-2, FC-3, `fullcontrol.docker.test.ts`); R5 uses `a11y.docker.test.ts` with the same skip. All fake-model tests use `FakeClaude`, `FakeBox`, `useSandbox` and `BOATHOUSE_FAKE_PROVIDER` (`S/testutil.ts:22,71`, `P/sandbox.ts:14`). R4's "no-new-privileges still set via docker inspect" is Docker-only; the Apple path has no such assertion and must not claim parity. One gap: `image-pin.test.ts` is ungated and file-only; both reports change its inputs (new packages, tag), so list it as a required update, not optional.

## 5. Things the reports missed (own searches)

- M1. No argv exec exists. `Sandbox.exec` takes a shell string run under `bash -lc` (`P/docker.ts:447`); `ExecOpts.as` is `'screen'` only (`S/slots.ts:25`). Add one generic argv exec first (core generic hook), then window management, launch, clipboard and install can all be argv-safe.
- M2. Apple backend drops `--security-opt` and `--pids-limit` (`P/backend.ts:75-77`). Any claim that depends on `no-new-privileges` (R4 section 5.4, 8, FC-3) is false there. Neither report mentions it.
- M3. `capsOf().tools` is always true (item 15). `contextWindow` is the real size gate: R5's `tree` list budget (8000 tokens, shared) can exceed a small local window. `LOCAL_DEFAULT_WINDOW` is 32768 (`S/providers/caps.ts`); gate the look budget on `capsOf(model).contextWindow`, as the owner asked ("context size"). Neither report scales the budget by window.
- M4. Vision gate by regex on custom endpoints (`CUSTOM_VISION`, `S/providers/caps.ts` ~line 49): a name guess, correctable per model in Settings. State this in the agnostic test plan; tests should use owner overrides, not names.
- M5. `sessionSkip` is chat-scoped and `skipSource` is always true (items 12 and 13). Any grant design must key on the chat session and be cleared at turn end for background sources.
- M6. A click into a password input already classifies as `login` (`P/password.ts:12,66`). Report 4 should lead with the true gap (Tab, autofocus, native apps, `key`, `type` after focus) and not imply typing is unguarded everywhere.
- M7. The Bot's `held()` password branch is cosmetic: the owner-hold case is already blocked by `blocksBot` (`P/control.ts:85-88`). A test for 3.7 must set `control.active` false (R4 does say so).
- M8. Xvfb `-ac` and x11vnc `-nopw` (`docker/box-display/box-display`): the Bot's shell can already read the X clipboard once xclip exists, and can already xdotool the browser. This is existing design, but it limits what the two-bus argument in R5 buys.
- M9. The owner-Mac path (`agent_desktop`) shares `MAX_ACTIONS_PER_TURN` (`P/desktop.ts:9,193`). R4 5.6 keeps the export, but a function-valued cap must not raise the Mac limit.
- M10. Chromium URL policy blocks `file://`, `devtools://`, `chrome://settings/*` only (`P/docker.ts:421`). Accessibility `set_text` on the omnibox (R5) can reach other `chrome://` pages such as the password manager. Add `chrome://password-manager/*` to the blocklist when a11y lands, and make the helper treat Chromium native password dialogs as sensitive.
- M11. Tool-result images for tree mode: wire `images: false` already swaps to `IMAGE_NOTE` (`S/providers/wire.ts:95,106`), so even a bug that attaches a screenshot in tree mode would degrade, not crash; but the owner thumbnail path (`c.attach` second argument, `P/tool.ts:105`) would still display. The wire test R5 proposes is right.
- M12. Image size and build: R4 adds GUI office, editors, viewers (about +300 MB, called an owner call). R5 adds about 25 MB. Not both without telling the owner the sum; the box memory default is 2 GB (`P/docker.ts:195`).

## 6. Corrections the designer must apply

1. Rewrite R4 5.5. A `sessionSkip` grant is Skip for the whole chat. Waived: login, destructive shell commands, `box_install`, `deliver`, danger-list hits. Kept: vault, send, payment (kernel floors). Do not claim otherwise.
2. Make login a hard refusal in the `computer` tool while a grant is active (return text telling the Bot to use `request_handoff`), and add a hard Bot-side refusal for typing into any password field (fail closed when the browser is live; AT-SPI `password text` for native). Do not rely on a card, because Skip waives cards.
3. Key the grant by chat session (`t.mSessionId`), never by agent, and drop it when the run source is a routine or heartbeat. Check `S/plugins/missions/index.ts:60` for the pattern.
4. Add one generic argv exec to `S/slots.ts` (user: box, screen or root; stdin; timeout; signal) as a prerequisite package. Drop `Sandbox.installPackages?` and `SandboxDisplay.a11y?`; implement apt and a11y in the plugin on top of it.
5. Never put package names or model text into `PROVISION` or any `sh -c` string. Reinstall after rebuild by a separate argv exec with `--` and a `^[a-z0-9][a-z0-9+.-]{1,60}$` check.
6. `box_install`: refuse when the backend lacks `no-new-privileges` (Apple), or use a fixed allowlist; after install, list and refuse new setuid files. Add this to the FC-3 real-Docker test and a unit test for the Apple branch.
7. Clipboard: pass `clipboard_read` through `redactSecrets`, cap 100000, document that the X clipboard is shared across `box` and `chrome` (no X auth), and refuse `clipboard_write` plus paste into a password field.
8. Remove `'none'` from R5, or first add a generic per-model `tools` override in `providers/registry.ts` and `caps.ts` and test it. State that `tools` is always true today.
9. Make the cursor and grok decision explicit: BC-1 excluded them by name; R5 tree mode re-includes them by capability. Put it as an owner call, with a default of "tree mode for any model whose `vision` is false" only if cli-chat tool results are confirmed to carry text (`S/plugins/cli-chat/client.ts:324,403`, UNVERIFIED for tool-result text round trip in the Cursor and Grok CLIs).
10. Scale the tree and page-map budget by `capsOf(model).contextWindow` (for example at most 5 percent of the window, floor 1500 tokens), not a fixed 8000. Add a test with `local:` and a 32768 window.
11. Fix the loop-notice claim in R5 5.2. `S/loop.ts:52,1314-1316` is for owner-sent images only; tree mode needs its own description text.
12. Add to the taint gate regexes: `box-a11y`, `Atspi`, `pyatspi`, `gi.repository`, `xclip`, `wmctrl` (`P/tools.ts:33`), so the Bot's shell cannot drive GUI apps without the tool's gates after untrusted content.
13. Quote model-supplied helper args as `--name=VALUE`; validate window ids as integers; `computer_window` must never concatenate a title into a shell string.
14. Add `chrome://password-manager/*` (and any other credential page) to the managed URL policy at `P/docker.ts:421` before the a11y helper can `set_text` into the omnibox.
15. Do not state "Skip does not waive" for tainted box_shell EGRESS commands until checked: `P/tools.ts:48` comment conflicts with `S/approvals.ts:417`. Mark UNVERIFIED and add a loop-level `FakeClaude` test under `skipPermissions` and under a `sessionSkip` grant.
16. Keep `MAX_ACTIONS_PER_TURN` as a fixed export for `agent_desktop` (`P/desktop.ts:9,193`); give the box tool its own function-valued cap and test that the Mac cap does not move.
17. Correct line cites: `HARDENING_FLAGS` is `P/docker.ts:146-148`; claude caps rows are `S/providers/caps.ts:60-61`, cursor/grok is line 63; the `tools` "no code gates it" comment is on `parallelTools`.
18. List `P/image-pin.test.ts` as a required file in every package that changes the Dockerfile (it greps packages, users, `sudo`, broker flags, `EXPOSE`), and add an assertion that a11y packages are present and that `--force-renderer-accessibility` is the only new broker flag.
19. In the grant design, state that the approval-card "drive for 15 minutes" button needs a card-action hook that does not exist; ship the settings route and a UI select first, and write the generic hook as a separate package if wanted.
20. Report the existing X-server no-auth fact (`-ac`) in both reports, so nobody counts the separate AT-SPI buses as the whole isolation story.
