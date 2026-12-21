# Any tool-calling model drives the whole bot computer (accessibility mode)

Read-only research, 2026-12-20. Code: `/Users/natejly/Desktop/personal-agent/wt.noindex/int-base-1220` (origin/build, f1961cda9). Paths are relative to the checkout root. `computer/` below means `packages/server/src/plugins/computer/`. `server/` means `packages/server/`. BC-1 (`audit-1219/qa/fix-BC-1.md`) is treated as landing: `forProvider` gets a fifth `model` argument and `offersScreen(provider, model)` decides by `capsOf(model).vision`. I did not redo it.

Owner direction used: bots get full control of the bot computer (Freefall-like: read any app through accessibility, act by element or by mouse and keyboard, run commands, any model). Realtime and live video are out of scope. Every feature works with any model the app supports, gated on what the model can do, never on provider or name.

## 1. Short answer

1. Today a model with no image input gets no `computer` tool at all, and BC-1 keeps it that way (BC-1 gate is vision only, plus explicit `cursor`/`grok` exclusion). That is a provider-name gate in disguise: cursor and grok are text-only models with tool calling (`server/src/providers/caps.ts:63-64`: `vision: false`, `tools: true`), and a tree-only mode needs no images, so they can be served too.
2. In Chromium the page map already lets a model act on element N without typing coordinates. But it is an interactive-elements list only, so a model with no vision can click through a site but cannot read most page content. It cannot finish many browser tasks with it alone (section 2.4).
3. Nothing outside Chromium has a tree today. The image has no at-spi2-core, no dbus, no python3-gi (section 3.1). Native apps (Terminal, file manager, GTK dialogs, Chromium's own toolbar and dialogs) are screenshots plus coordinates only.
4. Proposal: a small helper `box-a11y` in the image (python3 + Atspi through gi) that prints numbered-ready JSON for the focused or all windows and acts by element. The server runs it with the same `docker exec` argv-only path as xdotool, merges it with the Chromium page map into one numbered list, and shows a vision model screenshot + tree, a text model tree only (no image part, no scrot).
5. Safety (login, payment, send, password) is moved from "browser DOM only" to "any element that has facts", reusing the pure `kindOf` and `classifyControl`.
6. Three packages: A (image + helper + server exec method), B (tree mode in the computer tool, capability gating, readable page text), C (safety from the tree + tests). A and B can run in parallel after the helper JSON contract is fixed (section 4.3).

## 2. How the page map works today (evidence)

### 2.1 Built

- `look()` asks the box which window is active: `xdotool getactivewindow getwindowclassname getwindowname` (`computer/tool.ts:113`). If the class matches `chromium` (`tool.ts:116`) it opens CDP and calls `pageMapText` (`tool.ts:119`).
- `pageMapText` returns '' unless the window is Chromium and CDP is up (`computer/pagemap.ts:330`). Otherwise it calls `readPageMap` then `formatPageMap` (`pagemap.ts:333-334`).
- `readPageMap` attaches to the page target(s) and every iframe target and runs `DOM.getDocument`, `DOMSnapshot.captureSnapshot` and `Accessibility.getFullAXTree` per frame (`pagemap.ts` collect/readPageMap, the `SNAP` options at line 11).
- `formatPageMap` keeps an element only if its role is in `ROLES` (button, link, textbox, checkbox, combobox, menuitem, tab, ...; line 5), or its tag is in `TAGS` (line 6), or it is clickable (`pagemap.ts:214-221`, the `take` function). It drops hidden, off-screen and occluded elements. It redacts names and values with `redactSecrets` and hides password and cc-* autocomplete values (`pagemap.ts:7,224-227`).
- Each line is `[n] role "name" "value" [x,y,w,h]` (`lineOf`, `pagemap.ts:~108`). The list is cut to about 8000 tokens (4 chars per token) with `…N more` (`pagemap.ts:9,238-240`).
- CDP runs over the box pipe: `docker exec -i -u chrome <box> socat - UNIX-CONNECT:/home/chrome/run/cdp.sock` (`computer/docker-display.ts:85`), brokered by `server/docker/box-display/box-cdp-broker`.

### 2.2 Shown

- The `screenshot` action returns `Screenshot attached (WxH).` plus the map text (`tool.ts:247`). Every acting action returns "Done: ... A fresh screenshot is attached." plus a diff of what changed plus the map (`tool.ts:259,273`). The model always gets an image first: `shot()` runs scrot + convert and attaches the JPEG (`tool.ts:92-107,243,255,269`).
- The tool description tells the model that elements are numbered and that `click_element` and `type_element` use the number (`tool.ts:150`).

### 2.3 Acted on

- Schema: `element: integer` "The [n] from the page map, for click_element and type_element" (`tool.ts:156`). The model sends no coordinates.
- `prepare` turns the number into a coordinate before the approval card (`tool.ts:169-173`); `run` does the same if needed and errors with "No element [n]. Take a screenshot while the browser is focused." (`tool.ts:203-209`).
- The number is looked up in a per-Bot map of bbox centers (`rememberElements` / `elementCenter`, `pagemap.ts:93-97`). The action is then an ordinary xdotool click at that pixel (`tool.ts:250-253`: `d.input(... click ...)`, then `type` for `type_element`). So it acts by element from the model's view, but the mechanism is still a mouse click at the center. There is no focus, press, set-value or select by element.
- Numbers are replaced on every look (`pagemap.ts:333-337`). Nothing tells the model which look a number belongs to. A number from an older look silently points at a different element after the page changed. The tool returns a fresh map after each acting action (`tool.ts:259,273`), which limits this in practice, but there is no stale check.
- The map covers page content only. The address bar, tabs and Chromium's native dialogs (file picker, permission bubble) are not in it (CDP sees the page, not the browser UI). The model uses `ctrl+l` to type an address (`tool.ts:150`).

### 2.4 Could a model without vision finish a browser task with it alone?

No, not reliably. Reasons, each with evidence:

1. It is not offered the tool: non-Claude providers get `box_shell` text without the `computer` sentence (`computer/tools.ts:29`, `computer/index.ts:75-77`), and BC-1 gates on `vision`.
2. Even if offered, `shot()` attaches an image on every look (`tool.ts:105`), and the wire replaces it with `IMAGE_NOTE`, "Tell the owner you could not see it, and do not guess" (`server/src/providers/wire.ts:82,95,106`). That text steers a text model to give up.
3. The map holds interactive elements only (`pagemap.ts:5-6,214-221`). Headings, paragraphs, table cells, search results text, error text and confirmation messages are not in it unless they are links or buttons. A text model can fill a form and click, but cannot read the answer.
4. The `done` check passes only if the evidence string appears in URL, title, dialog or the map text (`computer/feedback.ts:69-70`). A page whose proof is plain text cannot be confirmed.
5. The bbox is printed on each line (`pagemap.ts:~108`), which costs tokens and means nothing to a model that cannot see.
6. Step feedback compares a screenshot hash (`feedback.ts:16,36`); with no image it needs another signature (section 5.2).

So Chromium text-only mode needs one change in the map itself: an optional readable-text mode (section 5.4).

## 3. The image and AT-SPI

### 3.1 What is installed (`server/docker/box-display/Dockerfile`)

- Packages: xvfb, openbox, chromium, x11vnc, x11-xserver-utils, tint2, xterm, lxterminal, pcmanfm, adwaita-icon-theme, fonts, xdotool, scrot, imagemagick, socat (lines 11-27). LibreOffice headless components, poppler, python3-pip, python3-pil, python3-lxml (lines 34-45). `--no-install-recommends` is on every install (lines 11, 34).
- Not present: at-spi2-core, dbus, dbus-x11, python3-gi, gir1.2-atspi-2.0, python3-pyatspi. A repo-wide search for dbus, at-spi, atspi, NO_AT_BRIDGE and force-renderer-accessibility under `server/docker` and `server/src` found nothing. So today there is no accessibility bus in the box at all.
- python3 exists (the Dockerfile installs python3 packages and pip at lines 34-45, and the pptx helper scripts are python, lines 61-62 `COPY pptx`). Exact interpreter version: UNVERIFIED (bookworm normally ships 3.11).
- Libraries that arrive as hard dependencies are UNVERIFIED: libatspi2.0-0 and libatk-bridge2.0-0 come with chromium and GTK3 in Debian, but the daemons (`at-spi-bus-launcher`, `at-spi2-registryd`) are in at-spi2-core, which is only a Recommends. With `--no-install-recommends` it is probably absent. Verify: `docker run --rm boathouse-box-display:2 dpkg -l at-spi2-core libatk-bridge2.0-0 dbus`.

### 3.2 Two users, two buses

- The screen and browser belong to user `chrome`; the Bot's shell and GUI apps it starts belong to `box` (`Dockerfile:50-56`, `computer/docker-display.ts:62-63`). `box-term-listen` starts lxterminal and pcmanfm as `box` (`server/docker/box-display/box-term-listen`). Chromium, openbox and tint2 are `chrome` (`box-display`, `box-cdp-broker:11`).
- A session or accessibility bus is per user (dbus EXTERNAL auth checks the uid). So `chrome`'s apps and `box`'s apps would be on two different AT-SPI buses. That matches the isolation goal: the Bot's shell must not read the browser (`Dockerfile:50-52`). A shared bus would let the Bot's shell read the accessibility text of logged-in pages and typed values. Reject it.
- Design consequence: one helper, run as either user; the server runs it as `chrome` and as `box` and merges. Whether a root exec can read both buses is UNVERIFIED; do not rely on it.

### 3.3 What each app exposes (expected; all UNVERIFIED until A verifies in the image)

| App | Toolkit | Over AT-SPI | Notes |
|---|---|---|---|
| chromium | own, Linux AX bridge | Full web tree (document, links, buttons, entries, headings) plus the browser UI (toolbar, omnibox, tabs, dialogs) | Needs accessibility turned on, see 3.4. Exact role names and which browser-UI parts appear: UNVERIFIED. |
| lxterminal | GTK3 + VTE | Window, tab, menu bar, and a terminal widget with text (role `terminal`) | GTK3 loads atk-bridge at startup when a bus exists and `NO_AT_BRIDGE` is unset. Whether VTE returns the visible text through the Text interface: UNVERIFIED. Typing still goes by `key`/`type`. |
| pcmanfm | GTK3 | Window, toolbar, tree and icon view with file names | Likely good. UNVERIFIED. |
| GTK dialogs (file open/save from Chromium) | GTK3 | Full | UNVERIFIED. |
| openbox | Xlib, no toolkit | Nothing. Frames, root menu and window decorations are not accessible objects | Window titles still come from X (`xdotool getwindowname`). |
| tint2 | Cairo/Pango | Nothing expected | The dock launchers are reachable only by click at a coordinate (vision) or by running the program from `box_shell`. UNVERIFIED but there is no ATK use in tint2 to my knowledge. |
| xterm | Xt/Xaw | Nothing | Fallback terminal only (`box-term-listen`). |
| LibreOffice (nogui parts) | headless | Not a screen app | Out of scope; used headless to render files. |

### 3.4 Turning Chromium accessibility on

Three parts, all UNVERIFIED as a sequence and to be proven by package A:

1. A session bus for `chrome`: `box-display` starts `dbus-daemon --session --fork --print-address` (or `dbus-launch`), writes the address to `/home/chrome/run/dbus.env`; `box-browser` and the helper source it. The AT-SPI bus is then auto-started (`at-spi-bus-launcher`) and its address is advertised on the session bus and on the X root property `AT_SPI_BUS`.
2. The flag: add `--force-renderer-accessibility` to the spawn list in `box-cdp-broker:11` (the list already ends with `...process.argv.slice(2)`, but `box-browser` is run with no args, `computer/browser.ts:42`, so the broker line is the place). This makes renderers build the AX tree. Cost: some page slowdown, only for boxes (that the owner turned on).
3. Tell the toolkit a client exists: set `org.a11y.Status.IsEnabled` and `ScreenReaderEnabled` true on the session bus when the helper first runs (Chromium and GTK watch these). An alternative is `GTK_MODULES` / `GNOME_ACCESSIBILITY=1` in the environment. Which is enough: UNVERIFIED. Test: with the flag, `Atspi.get_desktop(0)` must list Chromium as an application with a document child.

CDP stays the better source for page content (it already has bbox, occlusion and iframes). AT-SPI adds what CDP cannot see: Chromium's own UI and native dialogs. So the merged list for a focused Chromium is page map first, then browser-UI nodes.

## 4. The helper: `box-a11y`

### 4.1 Shape

- File: `server/docker/box-display/box-a11y` (python3, `gi` Atspi). Copied and chmod 755 like the other scripts (`Dockerfile:56-58,61` pattern). Packages to add to the Dockerfile apt list: `at-spi2-core dbus dbus-x11 python3-gi gir1.2-atspi-2.0` (UNVERIFIED size, likely 20-30 MB).
- It reads `DISPLAY=:1` and the bus address from env or `/home/<user>/run/dbus.env`. One exec per command, no daemon. Exits nonzero with one stderr line on failure.
- Commands (argv only):
  - `box-a11y snapshot [--scope focused|all] [--max-nodes N] [--max-depth N] [--query TEXT]` prints one JSON document (4.3).
  - `box-a11y act --id ID --verb press|focus|set_text|select|expand|collapse|scroll_to [--role R --name N]` performs one action. `set_text` reads the text from stdin (never argv). `--role/--name` is the stale check: if the live element differs, exit 3 `stale`.
  - `box-a11y at --x X --y Y` prints facts for the deepest accessible at a screen point.
  - `box-a11y focus` prints facts for the focused element.
- Id format: `<busname>|<object-path>` (for example `:1.7|/org/a11y/atspi/accessible/42`). Opaque to the model and to the server. Regex `^[A-Za-z0-9_.:/|-]{1,200}$`.
- How actions map: `press` = `Atspi.Action.do_action` for the first of click/press/activate/jump; `focus` = `Component.grab_focus`; `set_text` = `EditableText.set_text_contents` (falls back to `grab_focus` and tells the server to type); `select` = `Selection.select_child` or the Action `select`; `expand` = Action `expand or contract` / state; `scroll_to` = `Component.scroll_to`.
- Defense in depth: the helper refuses `set_text` into an element whose role is `password text` unless `--allow-password` is passed, and the server never passes it. The server-side approval gate (section 7) is the real rule.

### 4.2 Run through the same exec path as xdotool

- Add one optional method to `SandboxDisplay` (the plugin-facing slot type in `server/src/slots.ts:41-49`; a generic optional member, so no feature code lands in core): `a11y?(agentId, args: string[], o?: { as?: 'screen' | 'bot'; input?: string; timeoutSec?: number }): Promise<{ code: number; stdout: string; stderr: string }>`.
- Implement it in `computer/docker-display.ts` next to `input` (line 133): `await awake(id)`, then `run(['exec', ...(who -u chrome|box), name(id), ...ENV, 'box-a11y', ...args], { input, killAfterMs })`. This is the same `run(['exec', name, ...ENV, 'xdotool', ...args])` shape (`docker-display.ts:136`). User text goes in `input` (stdin, `RunOpts.input`, `docker.ts:55-60`), so it is never in argv or a shell. Which `-u` to use: `chrome`/`box` only when `box.isolated(id)` (as `start()` does, `docker-display.ts:63`); an older image without the users gets no `-u` and the Bot is told there is no accessibility on this computer.
- A pure `a11yArgs(cmd)` (like `xdotoolArgs`, `docker-display.ts:27-48`) validates verbs from a whitelist, ids by the regex above, integers by `int()` (`docker-display.ts:20-23`), and rejects anything else. Tested without Docker.
- Apple container: same argv through `container exec` (the backend already translates docker argv, `computer/backend.ts:75-98`, and `start()` already uses `-u chrome`). UNVERIFIED on a real Apple container.
- The Bot's own shell must not be a way around the approval card: add `box-a11y` to the `DRIVES_SCREEN` regex (`computer/tools.ts:33`) so a shell command that runs it after untrusted content asks, like xdotool does. The helper run by `box` sees only `box`'s own bus, never Chromium (section 3.2).

### 4.3 JSON contract (snapshot)

```
{ "windows": [ { "app": "lxterminal", "title": "Terminal", "focused": true,
    "rect": [x,y,w,h], "a11y": true,
    "nodes": [ { "id": "...", "d": 2, "role": "push button", "name": "Close",
      "value": "", "text": "", "states": ["enabled","focusable","focused"],
      "actions": ["press"], "rect": [x,y,w,h],
      "ctx": { "form": true, "composerNear": false } } ] } ],
  "truncated": 0 }
```

- Nodes are in tree order. Only useful nodes are emitted: interactive roles, text-entry roles, containers that name a group (menu, list, tree, dialog, toolbar), and when `text=true` the readable roles (heading, paragraph, label, static, table cell, terminal, document text).
- A window with no accessible app: `"a11y": false` and only the X facts (`xdotool getwindowname`, geometry). That is how "no accessibility" is reported.
- Password elements: `"value": ""`, `"states"` includes `"password"`. The helper never returns their text.
- The `ctx` facts (form ancestor within 6 levels, an editable sibling within 6 levels) are what `kindOf` needs (`computer/password.ts:20-33`).
- Hard limits inside the helper: 800 nodes walked, depth 14, 4 s wall time, 200 chars per name, 400 per value, 600 per terminal/document text. Over the limit sets `truncated`.

## 5. The server side

### 5.1 Numbering and registry

- New file `computer/a11y.ts` (pure parts testable without Docker):
  - `parseSnapshot(json)` with strict checks (same defensive style as `pagemap.ts`, ignore malformed nodes).
  - `mergeLook(pageMap, trees)` gives one numbering `[1..N]`: page-map elements first (CDP source), then native nodes (AT-SPI source), per window, focused window first.
  - A per-Bot registry `elements: Map<n, { src: 'cdp'|'atspi', user?: 'screen'|'bot', id?: string, role, name, rect, facts }>` plus `look` counter. `rememberElements`/`elementCenter` (`pagemap.ts:93-97`) stay as they are for CDP; `elementCenter` falls back to the registry rect center, so `click_element` keeps working for both sources.
  - Rendering: `[n] role "name" ="value" {states} <verbs>` (no bbox in tree-only mode; bbox kept for vision mode). Window headers: `Window "Terminal" (lxterminal) focused`. Windows with `a11y:false`: `Window "xterm" (no accessibility tree)`.
- Output cap: the same 8000-token budget (`pagemap.ts:9`) shared across the whole look: window list headers always; the focused window gets up to 5000; others 1500 each; over the cap prints `…N more in <window> (call look with window=<name> or query=<text>)`. Parameters `window` and `query` re-run `snapshot --scope` / `--query` so the model can drill in rather than flood.
- Stale numbers: every look result starts with `Look #k` and the registry stores k. Acting actions take an optional `label` (the name the model believes it is clicking, e.g. `label: "Close"`); on mismatch with the registry entry the tool returns "Element [n] is now \"X\", not \"Close\". Take a new look." The helper's `--role/--name` check catches the second source of staleness (the element changed between look and act). Both are cheap; neither needs extra exec for the first one. After an acting action the tool already returns a fresh look (`tool.ts:259,273`), so the numbers in the latest result are always the live ones.

### 5.2 Tool behaviour by capability (built on BC-1)

Capability sources: `capsOf(model).vision` and `capsOf(model).tools` (`server/src/providers/caps.ts:9-15,77-79`; the `tools` field exists but "no code gates on it yet", line 16).

BC-1's `offersScreen(provider, model)` becomes `screenMode(provider, model): 'full' | 'tree' | 'none'`:

- `'full'` when `capsOf(model).vision` and `capsOf(model).tools` (screenshot + tree).
- `'tree'` when tools but not vision (tree only, no image parts).
- `'none'` when the model has no tool calling (the `computer` tool and its description sentence in `box_shell` are omitted, as today for non-offered models: `shellWithoutComputer`, `tools.ts:29`).
- No `provider === 'anthropic' | 'claude-cli' | 'cursor' | 'grok'` tests remain. Claude is `vision: true` through `caps.ts:61-62` (`claude-cli` and `anthropic` rows), so the unconditional Claude list is not needed. Keep one fallback for a missing model argument (hook called with a provider only): today's behaviour (BC-1 design item 4), so `toolrefs.test.ts` keeps passing.
- Cursor and grok: BC-1 excludes them because nothing shows their CLIs pass image parts to the model (BC-1 design item 4; `computer-tool-providers.md` section 2). In `'tree'` mode no image part is sent, so that doubt does not apply and they qualify through `capsOf(...).vision === false, tools === true`. If an owner override sets vision true on one of them, image support is still UNVERIFIED for those CLIs; keep an owner-visible note, do not special-case the name in code. This is a decision for the main session: either accept the override as given (model-agnostic, risk: a silent image drop) or have the override on cursor/grok still run in tree mode. I recommend the second, expressed as a capability: add `imageToolResults` to the provider caps `Caps` (`providers/wire.ts:~75`, `images: boolean` already exists on the wire caps and is `true` for the OpenAI wire, `openai.ts:16`) and gate the image on both. Package B should check what the cli-chat client reports.

Schema and description (one tool name `computer`, so the guide and `toolrefs.test.ts` keep working). `forProvider` returns the right ToolDef through `computerFor(mode)` in `computer/tool.ts`:

| | `'full'` (vision) | `'tree'` (no vision) |
|---|---|---|
| Description | Today's text (`tool.ts:149-150`) plus: "Each look returns a screenshot and a numbered list of elements for every app that exposes one; prefer element actions to coordinates." | No screenshot text at all. "You cannot see the screen. Each look returns a numbered text list of the windows and their elements. Act by element number. Windows marked (no accessibility tree) can only be driven by keyboard." |
| `action` enum | Today's list (`tool.ts:28`) plus `look` (alias of `screenshot`), `press_element`, `focus_element`, `set_text`, `select_element` | `look`, `press_element`, `focus_element`, `set_text`, `select_element`, `click_element`, `type_element`, `type`, `key`, `scroll`, `wait`, `done`. No coordinate actions, no `coordinate`/`start_coordinate` properties, no `screenshot`. |
| Result of a look | `Screenshot attached` + tree | Tree only. `shot()` is not called, no scrot, no `attach` |
| Feedback signature | screenshot hash (`feedback.ts:16`) | hash of the tree text (the `Observation.shot` field, `feedback.ts:8`, is just a string) |

- Existing actions keep working: `click_element` and `type_element` use the registry center and xdotool as now; for an AT-SPI element they first try the a11y `press`/`focus`, and fall back to the center click when the helper reports no such action (acting "by element or by mouse and keyboard").
- `set_text` is for editable fields (replaces the content); `type_element` focuses then types (appends) and is the route for terminals; `key` and `type` are unchanged and work for every model.
- Per-turn cap (`tool.ts:14,211-216`), waits, owner control (`blocksBot`, `tool.ts:201,218`), `audit` (`tool.ts:220`) and `untrusted` taint (`index.ts:81`) are unchanged and provider-independent. Audit records `{action, element, verb}`; `text` stays redacted (`auditRedact: ['text']`, `tool.ts:186`).
- `view_image` (`box_view_image`, `computer/tools.ts:96`) stays for vision models; a text model reading a file uses `box_read_file`. Not part of this design.
- The loop notice about images (`server/src/loop.ts:52,1316`) already tells the owner when the model cannot read images; in tree mode the owner message should say "this model drives the computer by text", which is plugin copy (`computer` description), not a loop change.

### 5.3 Apps with no accessibility

- Vision model: the tree lists the window as `(no accessibility tree)`, the screenshot is attached, and the description tells it to use coordinates. Same as today.
- Text-only model: the look says, per window: `Window "xterm": no accessibility tree. You can type and press keys in it, but you cannot read it. Use box_shell for command work, or ask the owner to switch to a model that can see.` One sentence, no guessing. The terminal case is usually solved by `box_shell` anyway (its output is returned).
- If the whole look has no a11y windows and the model is text-only, the tool returns that message and never an empty string.

### 5.4 Readable text in the Chromium page map

Add an options argument to `formatPageMap(frames, { readable })` (`pagemap.ts:~107`, the exported function): when `readable`, `take()` also keeps AX nodes whose role is heading, paragraph, StaticText, cell, listitem text, alert, status, and emits them as unnumbered lines `  · heading "Order confirmed"` (no `[n]`), ordered with the numbered ones, same redaction, same token budget (the `render` loop at `pagemap.ts:238-240` drops from the end; drop unnumbered text lines first). `elementLines` (`feedback.ts:19`) already strips `[n]`; add the `·` lines to the same list so diffs and `checkDone` see them. Only `'tree'` mode passes `readable`; vision mode output is byte-identical to today.

## 6. Test plan

### 6.1 With fakes (no Docker)

All run with `tsx --test`, next to the code (repo convention, `CLAUDE.md` Conventions).

- `computer/a11y.test.ts` (new, pure): parse a canned snapshot JSON (valid, malformed node, truncated, `a11y:false` window, password element with a value that must never appear); merge numbering with a page map; caps and the `…N more` line; `label` mismatch message; registry replaced by a new look; `mergeLook` order (page map before native, focused window first).
- `computer/docker-display.test.ts` (extend; same `setup()` with a fake `run`, lines 10-25): `a11yArgs` whitelist and bad ids; the exec argv for `a11y` is `['exec','-u','box'|'chrome', name, 'env','DISPLAY=:1','box-a11y', ...]`; user text only in `input`, never in argv; a non-isolated box runs with no `-u`.
- `computer/computer-tool.test.ts` (extend; `fake()` at lines 22-33, add `a11y` to the fake display): in `'full'` mode a look attaches one image and includes the tree; in `'tree'` mode `shots` stays empty and `attached` stays empty (no image part, no scrot call); `press_element` calls `a11y` with the right id and `--role/--name`; `set_text` puts the text on stdin; `click_element` falls back to the center click when the helper says no action; stale element returns the label message; no-a11y window message for a text model; action cap and `blocksBot` still apply.
- Capability gating: a test table over `(provider, model)` pairs: `openai:gpt-6.1-terra` full; `local:llava-1.6` full; `local:llama-3-8b` tree; `cursor:auto` and `grok:default` tree (not none); a model whose caps say `tools: false` (override) none; Claude full with and without a model; the `box_shell` description follows the same decision (extends the BC-1 test).
- `computer/pagemap.test.ts` (extend): `readable: true` keeps headings and paragraphs as unnumbered lines, is off by default, and output without the option is unchanged for the existing fixtures.
- `computer/password.test.ts`-style cases inside `computer-tool.test.ts` for section 7 (a11y facts for login, payment, send, password).
- Feedback: tree hash used as `shot`; "The screen changed" fires on a tree change in tree mode.
- Wire: a tree-mode tool result contains no image block (so `parts(m, images=false)` produces no `IMAGE_NOTE`, `providers/wire.ts:95,106`). Fails if an image slips in.

### 6.2 Gated real-Docker test

New `computer/a11y.docker.test.ts`, modelled on `isolation.docker.test.ts:11-15`: `skip: !process.env.BOATHOUSE_DOCKER_TESTS`, needs `BOATHOUSE_BOX_IMAGE=boathouse-box-display:2` (new tag: `:3`, since the Dockerfile changes and the tag is bumped; the tag name appears in `Dockerfile:1` comment and in the image code, so package A updates both).
Steps: start the display; start lxterminal and Chromium; run `box-a11y snapshot --scope all` as `box` and as `chrome`; assert lxterminal appears under `box` with a terminal-role node and does not appear under `chrome`; assert Chromium appears under `chrome` with a `document web` node and an entry for the omnibox; run `act press` on a Chromium test page button and assert the page changed (use a `data:` URL page with a button that changes the title); `act set_text` on an input and read the value back through CDP; stale check (change the page, act with old role/name, expect exit 3); confirm the `box` helper cannot see Chromium nodes (isolation, section 3.2); confirm xterm reports `a11y:false`. Print the role-name list seen (feeds the UNVERIFIED items below).

## 7. Safety from the tree

Today: the gate is browser-DOM only. `prepare` asks CDP for facts about the element at the clicked pixel or the focused element (`tool.ts:167-183`, `password.ts:45-68,94-105`), and the comment says "Only for web pages in the browser; a native window is not seen" (`tool.ts:166`). `passwordFocused` returns false when the browser cannot be asked (`password.ts:119-124`). `held()` refuses typing into a password field only while the owner holds the screen (`tool.ts:138-144`).

Design, all inside the plugin:

1. Facts from the tree: build `Facts` (`password.ts:20`) from an a11y node: `tag` = BUTTON for `push button`/`toggle button`/`button`, INPUT for `entry`/`text`/`password text`; `role`; `type` = `password` for `password text` (and `submit` when the node has the `default` or Chromium `submit` marker, UNVERIFIED); `entry` = editable roles; `named` = has a name; `inForm`, `composerNear` from the helper's `ctx`; `iframe` = role `internal frame`; `text` = name + description + accessible id + the word `password` for password elements (so `classifyControl` sees it, the way `FACTS` joins `attr('type')`, `password.ts:66`). Then call the existing pure `kindOf` (`password.ts:25`). No new keyword lists, so web and native agree.
2. Element actions: `prepare` reads the facts the look stored in the registry (no extra exec), takes the strictest of CDP and a11y (export `rank`, `password.ts:70`), and sets `_sensitive` as it does now (`tool.ts:179-181`). `press_element`, `click_element`, `type_element`, `set_text`, `select_element` all go through it. Gestures on a focused native control (`key Return`, newline in `type`) call `box-a11y focus` and judge the focused element (`gestureOf`, `password.ts:36-42`).
3. Coordinate clicks in a native window (vision models): `box-a11y at X Y` gives the element under the point; same verdict. If the helper cannot answer for a window that claims `a11y:true`, fail closed to `'send'`, as `probeClick` does (`password.ts:99`). A window with `a11y:false` is "not seen", as today (documented, and vision models still have the screenshot).
4. Password fields: a `password text` element is always `login` (forces the approval card even when the surface is "always allow"; `destructive`, `tool.ts:183`); `set_text` and `type_element` into it show only length in the card (`auditRedact`, `tool.ts:186`). If the owner holds the screen, `held()` refuses typing when the focused element is a password in either source: extend `probes.password` (`tool.ts:21`) to ask a11y when CDP says no or is absent.
5. Login, payment, send in native apps come from names (`classifyControl`, `password.ts:10-16`): "Sign in", "Pay", "Place order", "Send" in a GTK or Chromium UI dialog.
6. Prompt injection: tree text (names, values, terminal text) is untrusted exactly like a screenshot. The `computer` tool is already in `untrusted` (`index.ts:81`) and `gateWhenTainted: true` (`tool.ts:184`). The tree is redacted with `redactSecrets` like the page map (`pagemap.ts:1,224-227`). A text-only model is easier to talk into an action: keep approval default "ask"; the existing weak point (surface mode inert with "Let the Bot decide", `docs/autonomy-audit.md:16`, cited in `computer-tool-providers.md`) matters more here and stays an owner decision, not part of these packages.
7. Never leave the helper's `set_text` able to reach a password without the server flag (4.1).

## 8. Packages (1 to 3)

### A. Image, helper, exec method (the platform)

Files:
- `server/docker/box-display/Dockerfile` (apt: `at-spi2-core dbus dbus-x11 python3-gi gir1.2-atspi-2.0`; COPY and chmod `box-a11y`; tag bump)
- `server/docker/box-display/box-a11y` (new)
- `server/docker/box-display/box-display` (start the user session bus, write `/home/chrome/run/dbus.env`; set `IsEnabled`)
- `server/docker/box-display/box-cdp-broker` (add `--force-renderer-accessibility`, source the bus env)
- `server/docker/box-display/box-term-listen` and `box-env.sh` (a bus for `box`; GTK apps get the env)
- `server/src/slots.ts` (optional `SandboxDisplay.a11y`; type only)
- `computer/docker-display.ts` (`a11yArgs`, `a11y()`); `computer/docker-display.test.ts`
- the image tag constants in `computer/docker.ts` (`DISPLAY_BOX_IMAGE`) and the pinned-image test `computer/image-pin.test.ts` (check which files carry the tag: UNVERIFIED, grep before editing)
- `computer/a11y.docker.test.ts` (gated; written here so A verifies its own claims)

Done when: the gated test prints the role names for lxterminal, pcmanfm and Chromium and passes the isolation check.

### B. Tree mode in the computer tool and capability gating

Files:
- `computer/a11y.ts` (new: parse, merge, registry, render, caps) and `computer/a11y.test.ts`
- `computer/tool.ts` (`computerFor(mode)`, new actions, `look()` merge, skip `shot()` in tree mode, `label`, `window`, `query`)
- `computer/pagemap.ts` (`readable` option) and `pagemap.test.ts`
- `computer/feedback.ts` (use the tree hash; include `·` lines)
- `computer/index.ts` (`forProvider` returns the ToolDef for the mode; rewrite the comment BC-1 already rewrites)
- `computer/tools.ts` (the `box_shell` text follows the same mode; add `box-a11y` to `DRIVES_SCREEN`)
- `computer/computer-tool.test.ts` (modes, gating table, text-only no-image proof)

Depends on A only for the helper contract (4.3); can start with fakes against that JSON.

### C. Safety from the tree

Files:
- `computer/password.ts` (`factsFromNode`, export `rank`, a11y focus and point probes)
- `computer/tool.ts` (`prepare`, `probes`, `held` use both sources)
- `computer/computer-tool.test.ts` (login, payment, send, password from the tree; fail-closed; password never in output or audit)

Depends on B's registry. Small; could merge into B if the main session prefers 2 packages. I recommend keeping it separate because it is the part that needs an adversarial QA pass before merge.

Repo-rule check: no edit to `loop.ts`, `http.ts`, `db.ts`, `prompt.ts` or `snapshot.ts` beyond what BC-1 already does. The only core-ish touch is one optional method on the slot type in `server/src/slots.ts`, which is a generic plumbing type. No UI work; if a settings line is wanted ("Dev mode" copy), that is a later package.

## 9. Risks

- Accessibility on in Chromium slows pages and may change page behaviour. Mitigation: the flag is only in the box browser (`box-cdp-broker`), and CDP remains the page source.
- Two buses and two `docker exec`s per look add latency (hundreds of ms each; speed is not a goal, owner direction). A look is at most 3 execs: active window, `chrome` snapshot, `box` snapshot, all run in parallel.
- A tree that is wrong or empty is worse for a text model than for a vision model (no second opinion). The look must say so (5.3).
- Existing Bots gain a tree list in the result for vision models too. Output size grows; keep the budget shared (5.1) and test token counts on a busy page.
- Image growth: `box-display:3` adds packages. Existing Bots keep the old image until "Update" (`computer/computer-tool` error text at `tool.ts:202`); with an old image `a11y` is absent and the tool must degrade to today's behaviour with one clear line, not an error.

## 10. UNVERIFIED and how to verify

| Item | Verify in package A |
|---|---|
| Whether at-spi2-core, dbus, python3-gi are already in the image (Recommends) | `dpkg -l` in the built image |
| Exact AT-SPI role names Chromium exposes (for example `document web`, `entry`, `push button`, `link`, `heading`, `paragraph`, `password text`) and whether the omnibox, tabs and native dialogs appear | gated test prints the role list from a snapshot of a `data:` page; fix the role tables from the output |
| Whether `--force-renderer-accessibility` alone is enough, or `IsEnabled` / `GNOME_ACCESSIBILITY` is also needed | start Chromium with each setting, check `Atspi.get_desktop(0)` children |
| Whether Chromium returns the typed value of a password field (the helper must hide it regardless) and whether it marks it `password text` | snapshot a page with `<input type=password value=x>` |
| Whether lxterminal's VTE exposes visible text through the Text interface | snapshot, run `echo hello` via `type`, look again |
| Whether tint2 is invisible to AT-SPI (expected) and whether pcmanfm shows file names | snapshot |
| Whether the helper as root can read both buses (would allow one exec) | try `docker exec -u root`; do not rely on it |
| `at` (hit-test by point) accuracy and coordinate space under Xvfb (no scaling expected, 1280x800, `docker-display.ts:8`) | click test at known points |
| Whether `docker exec -u` with `container exec` works on the Apple backend | one run on macOS 26 with the container CLI (already used by `start()` for `-u chrome`) |
| Whether cursor and grok CLIs pass MCP image results to their model (affects only vision overrides, not tree mode) | read their client in `server/src/plugins/cli-chat/client.ts:324,403` and a live run; not blocking |
| Apple/Docker memory and time cost of `box-a11y snapshot --scope all` on a busy page | time it in the gated test, set the 4 s cap from the result |
