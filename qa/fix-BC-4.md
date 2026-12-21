# BC-4: Read any app through accessibility, act by element, safety from the tree, image :4

Spec (verify step). Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/bc-4`, branch `feat/bc-4-a11y`, created from `origin/feat/bc-3-input-windows` (fc115b7fe; origin/build 05f2bb194 is already in its history). Design: `audit-1219/design/bot-full-control.md`, section BC-4 (lines 142-175). Depends on BC-3 (shared `Dockerfile`, tag `:3` to `:4`, `P/image-pin.test.ts`, `P/tool.ts`, `P/docker-display.ts`) and BC-2 (argv exec, `P/password.ts`, `P/tools.ts`). Lands before BC-5. Note: the branch tracks `origin/feat/bc-3-input-windows`; the fix agent must push with `git push -u origin feat/bc-4-a11y`. If BC-3 moves, merge it again (no rebase).

P = `packages/server/src/plugins/computer`, D = `packages/server/docker/box-display`. No product code was changed in this step.

## Scope

Add AT-SPI reading for every native window in the box, merged with the Chromium page map into one numbered list; act by element (press, focus, set_text, select) with a stale check; classify login, payment, send and password from the tree; image `:4`. The Docker-only facts (role names, whether Chromium builds its tree from `--force-renderer-accessibility` alone, VTE text) cannot be settled here, so they get a gated test and manual QA lines.

## Findings

Ids are the design's Findings bullets in order. Status is against fc115b7fe.

| id | status | where now | fix plan |
|---|---|---|---|
| BC4-1 page map is Chromium only; `axtree.ts` is for the owner's Mac | confirmed | `P/pagemap.ts:330` (`!/chromium/i.test(windowInfo) || !cdp` returns ''); `P/axtree.ts:1-3` agent-desktop trees, pure; `look()` at `P/tool.ts:208-232` only calls `pageMapText` | new `P/a11y.ts` plus helper `D/box-a11y`; `look()` merges page map first, then native nodes, focused window first. `axtree.ts` is left alone |
| BC4-2 no AT-SPI in image; two buses needed | confirmed | Dockerfile apt lists at `D/Dockerfile:9,33,51` have no at-spi2-core, dbus, python3-gi; users `box` 1100 and `chrome` 1101 at line 70; `box-term-listen` runs as `box` (`P/docker-display.ts:148`), screen and Chromium as `chrome` (`:137`, `D/box-display`) | image `:4`: add `at-spi2-core dbus dbus-x11 python3-gi gir1.2-atspi-2.0`; `box-display` and `box-term-listen` each start one session bus per user (`chrome`, `box`); new `box-env.sh` lines set `GTK_MODULES`, `QT_ACCESSIBILITY=1`, `NO_AT_BRIDGE=0` for the Bot's shell only; no shared bus, no shared group, no sudo, no `EXPOSE`. Tag change at `P/docker.ts:158` (`DISPLAY_BOX_IMAGE`), plus every test that names `:3` |
| BC4-3 Chromium accessibility needs `--force-renderer-accessibility` | confirmed (flag need), sufficiency UNVERIFIED | broker spawn line `D/box-cdp-broker:11`; flags pinned by `P/image-pin.test.ts` (lines ~30-40 forbid `remote-debugging-port`, `9222`) | append exactly one flag, `--force-renderer-accessibility`, before `...process.argv.slice(2)`. Pin test: line gains only that flag. Sufficiency goes to the gated Docker test (Chromium nodes on a `data:` page); if the flag is not enough, record it and keep the page map as the web source of truth (the merge already prefers it) |
| BC4-4 element numbers replaced every look, no look id | confirmed | `P/pagemap.ts:93-97` (`rememberElements` replaces the whole map), `:333-337`; no counter anywhere | registry in `P/a11y.ts`: `n -> {src, user, id, role, name, rect, facts}` with a `Look #k` counter; `label` argument gives "Element [n] is now X, not Y. Take a new look."; helper `--role/--name` check is the second guard (exit 3). `elementCenter` falls back to the registry rect |
| BC4-5 native windows are not classified | confirmed | `P/password.ts:107-113` `withCdp` returns undefined off a web page; `P/tool.ts:269` comment "a native window is not seen"; `passwordGuard` `P/password.ts:124-130` returns `clear` with no browser | `factsFromNode` builds `Facts` from a node, then the existing `kindOf` (`P/password.ts:25`); export `rank`, take the stricter of CDP and a11y. Native coordinate click asks helper `at X Y`; a window that claims `a11y: true` and cannot answer fails closed to `send`. `a11y: false` window stays "not seen" (documented). `passwordGuard` also asks a11y so BC-2's refusal covers native apps |
| BC4-6 `box_shell` could drive GUI through python AT-SPI | confirmed, already narrowed | `P/tools.ts:33` `DRIVES_SCREEN` already contains `Atspi`, `pyatspi`, `gi.repository`, `box-a11y`, `box-ax`, `dbus-send` (BC-2 and BC-3), tested at `P/exec-argv.test.ts:135` | no new regex work except confirming `box-a11y` and `atspi` spellings; the helper runs as `box` only for the box bus, and the Bot's shell is already `box`, so it can run it: the helper is read-and-act on the Bot's own apps, which it can do anyway through its shell. The `chrome` bus is unreachable to `box` (file modes, session bus socket in `/home/chrome/run`, mode 700) |
| BC4-7 URL policy lets `chrome://password-manager` through | confirmed | `P/docker.ts:421` `URLBlocklist: ['file://*', 'devtools://*', 'chrome://settings/*']` | add `chrome://password-manager/*`; update the test that pins the policy string (search `URLBlocklist` in `docker.test.ts` and `box-chromium.test.ts`) |
| BC4-8 AT-SPI role names, VTE text, lxterminal, pcmanfm, GTK dialogs under Xvfb | UNVERIFIED, cannot be checked without a box (no xdotool here; BC-3 found no usable Docker daemon) | n/a | gated `P/a11y.docker.test.ts` prints the role lists; role mapping in `factsFromNode` is a table with a safe default (unknown role = not a button, but any unlabelled actionable control fails closed to `send`). Manual QA line below |

BC-3 carry-overs (from `audit-1219/handoff/BC-3.md` "Left" and DECISIONS.md line 1315). All confirmed present:

| id | status | where | fix plan |
|---|---|---|---|
| BC4-m1 middle-button `mouse_down`/`mouse_up` can paste PRIMARY into a password field | confirmed | `P/tool.ts:144` builds `mousedown` with `btn()`; the typed-text check at `:404` covers only `type`, `key`, `keydown`, `hold` | treat `mousedown` and `mouseup` with `button: middle` as text-typing: run `passwordGuard` first. Test in `input-actions.test.ts` |
| BC4-m2 `heldKeys` and `listed` not cleared on Bot delete, restart or turn end | confirmed | `P/tool.ts:76` (`heldKeys` Map, never cleared elsewhere), `P/windows.ts:41` (`listed`); hooks exist: `P/index.ts:139` `onAgentDelete`, `:188` `turnEnd` | export `forgetInput(agentId)` from `tool.ts` and `windows.ts`; call from `onAgentDelete`; on `turnEnd` release held keys (`keyup` for each) and drop them; clear the a11y registry in the same hooks. Also clear on box restart if a hook exists (check `index.ts`) |
| BC4-m3 `key_up` matches the key name exactly (`Shift` vs `shift_l`) | confirmed | `P/tool.ts:408-417` stores `da.key.toLowerCase()`; `:416` deletes the same string | normalise through `MOD_ALIASES` before add and delete |
| BC4-m4 `SINGLE_KEY` accepts xdotool command words (`exec`, `sleep`, `click`) | confirmed, harmless | `P/docker-display.ts:27` | reject a short deny list (`exec`, `sleep`, `click`, `mousemove`, `key`, `type`, `search`) as key names in `docker-display.ts:41`; low priority, add with a one-line test |

Refuted: none. Already fixed: none.

## Required change (summary of the design, with decisions)

1. **Image `:4`.** Dockerfile packages; `D/box-a11y` (python3, JSON on stdout, commands `snapshot`, `act`, `at`, `focus`; limits 800 nodes, depth 14, 4 s, name 200, value 400; password elements return an empty value and state `password`; `set_text` text on stdin only; refuses `set_text` on a password element itself; `--role=` and `--name=` always in `--flag=VALUE` form); `box-display` and `box-term-listen` start one session bus each, per user; `box-env.sh` toolkit variables; broker flag. Base digest, hardening flags and users unchanged.
2. **`P/a11y.ts` (new).** `a11yArgs` whitelist (verbs `press focus set_text select expand scroll_to`; ids `^[A-Za-z0-9_.:/|-]{1,200}$`; integers via `int()`); strict `parseSnapshot` (drops malformed nodes, caps again host-side); `mergeLook`; registry with `Look #k`; renderer `[n] role "name" ="value" {states}`; both users queried in parallel through `sb.execArgv` with `as: 'screen'` (chrome) and `as: 'bot'` (box). An old image without isolation gets "no accessibility on this computer". Names and values pass `redactSecrets`; password values never appear in output, logs or audit.
3. **`P/docker-display.ts` / `P/docker.ts`.** The a11y argv shape `exec -u box|chrome <box> env DISPLAY=:1 box-a11y ...`, text only on `input`. Check `execArgv1` (`P/docker.ts:465`) already maps `as` to `-u`.
4. **`P/tool.ts`.** `look()` attaches the merged list; actions `press_element`, `focus_element`, `set_text`, `select_element` added to `ACTIONS` (line 62) and the schema (line ~253); optional `label`; `click_element` and `type_element` try the a11y verb first and fall back to the centre click. `prepare` (line 270) classifies from the node. Description gains "prefer element actions to coordinates". Any added action changes `snapshot.golden.json`: regenerate with `UPDATE_GOLDEN=1` from packages/server and check the diff is only the tool text.
5. **`P/password.ts`.** `factsFromNode`, exported `rank`, a11y-aware `passwordGuard` and click classification as in BC4-5.
6. **`P/docker.ts:421`.** URLBlocklist gains `chrome://password-manager/*`.
7. BC-3 carry-overs BC4-m1 to m4.

## Decisions made here (no owner call)

- Keep two buses, one per user (design, and the honest limit in design line 40: Xvfb has `-ac`, so this protects the accessibility text only). Not a shared bus.
- `a11y: false` windows (xterm, some Java or SDL apps) are "not seen" and driven by keyboard; this is documented in the tool text, not blocked. Terminal windows: BC-6 owns that rule.
- If `--force-renderer-accessibility` does not produce Chromium nodes, ship anyway: the page map covers Chromium. Record the result of the gated test in the handoff note.
- The helper is not hidden from the Bot's shell: it acts only on the `box` bus, which the Bot's own apps already expose to its shell. No secrecy claim is made for it.
- Decision D4 (cursor and grok) is BC-5's; BC-4 changes no provider gate.

## Tests planned

Each fix needs a test that fails on the parent; prove it with the commit-first procedure in pkg-common.md.

- `P/a11y.test.ts` (pure, fixture JSON): valid, malformed, truncated nodes; `a11y: false` window; password node value never in output or audit; merge order (page map first, focused window first); `Look #k` and the stale-label message; `--name=VALUE` form (a value starting with `--` is data); ids failing the regex refused; caps host-side.
- `P/docker-display.test.ts`: argv for `a11y` calls is `exec -u box|chrome <box> env DISPLAY=:1 box-a11y ...`; `set_text` text only in `input`; old image gives "no accessibility".
- `P/computer-tool.test.ts` (fake `execArgv` returns fixture JSON): `press_element` sends the right id and role/name; `set_text` stdin; fallback to centre click when no action; login, payment, send, password classified from nodes through `prepare`; unlabelled native button fails closed to `send`; native coordinate click with a helper error fails closed; `set_text` and `type_element` into a password node refused.
- `P/password` tests: `factsFromNode` table, `rank` stricter-wins, `passwordGuard` with a11y says `password`.
- `P/image-pin.test.ts`: a11y packages present; broker line gains only `--force-renderer-accessibility`; tag `:4` (and `image-bc3.test.ts`, `docker.test.ts` tag strings); no `EXPOSE`; no sudo; users share no group.
- `P/docker.test.ts`: URLBlocklist includes `chrome://password-manager/*`.
- `P/input-actions.test.ts`: middle `mouse_down`/`mouse_up` on a password field refused (m1); `heldKeys` released and cleared at turn end and Bot delete, `listed` cleared (m2); `key_up Shift_L` releases `shift` (m3); `exec` as key name refused (m4).
- Gated `P/a11y.docker.test.ts` (skips without a Docker daemon and the image): role list for lxterminal, pcmanfm and Chromium on a `data:` page; `act press` changes the page; `set_text` read back through CDP; stale exit 3; the `box` helper cannot see Chromium nodes; xterm reports `a11y: false`; `isolation.docker.test.ts` still passes.
- `snapshot.golden.json` regeneration and a computer plugin e2e only if the schema change needs it.
- Manual QA (owner or QA round, needs a real box and model): `pnpm box:build`, then Update in Settings > Computer; a real model drives pcmanfm to create a folder by element only; password-manager URL blocked; BC-3 real-box checks (xclip, mousepad, gtk-launch, xdotool shapes) still pass.

## Commands (see the handoff note for logs)

All start with `export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH" &&`. From `packages/server`: `HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh pnpm exec tsx --test --test-timeout=120000 <files>`; typecheck `pnpm --filter @boathouse/server typecheck`; from the worktree root `pnpm test:scoped --no-e2e`. Test data root: `BOATHOUSE_DATA_ROOT` a fresh mktemp folder; never port 4000.

## Risks

- Shared files with BC-3 (`Dockerfile`, tag, `tool.ts`, `image-pin.test.ts`, `docker-display.ts`): BC-3 is not merged, so this branch carries it; a BC-3 fix round means merge again.
- `tool.ts` is about 430 lines of dense text; keep new logic in `a11y.ts` and call it from three places.
- Snapshot golden: tool schema change regenerates it; slots.test.ts has 3 failures that are on build's list already.
- Chromium may not expose a tree from the flag alone (BC4-3); the merge must degrade to page-map only without error.
- Fail-closed rule can make native clicks card too often: only a window with `a11y: true` and a nameless actionable control fails to `send`.
- No Docker daemon here: image build and gated test cannot run in this environment; the PR must say so and list them as owner QA.

## Blocking in review (from the design)

A shared bus or group, or any way for `box` to read `chrome` windows; `set_text` or `type_element` into a password element, or password text in output, logs or audit; unlabelled or unanswerable native controls passing as safe; model text in a flag position or a shell string; more than one new broker flag, any port or `EXPOSE`; a changed base digest or dropped hardening flag.

## Owner calls

None new. Real-box checks and `pnpm box:build` are owner steps, not decisions.

## Round 1 (fix agent, no review: finished the spec's scope)

Started from fc115b7fe (BC-3 round 5), worktree clean, origin/build already in history, no merge needed. P = `packages/server/src/plugins/computer`, D = `packages/server/docker/box-display`.

### What changed

- **Image :4 (BC4-2, BC4-3).** `D/Dockerfile`: `at-spi2-core dbus dbus-x11 python3-gi gir1.2-atspi-2.0`, COPY and chmod of the two new scripts, tag text `:4`. New `D/box-a11y-bus`: one session bus plus at-spi-bus-launcher per user, in a mode-700 directory inside that user's own home (`/home/box/.a11y-run`, `/home/chrome/run/a11y`), unix sockets only, `env` mode prints exports and pins `AT_SPI_BUS_ADDRESS` per user (the X root property `AT_SPI_BUS` is shared on one display, so each user pins its own). Started from `box-display` (chrome), `box-term-listen` (box), `box-browser` (Chromium joins chrome's bus) and `box-env.sh` (the Bot's shell, box only, plus `GTK_MODULES`, `QT_ACCESSIBILITY=1`, `NO_AT_BRIDGE=0`). `box-cdp-broker`: exactly one new flag, `--force-renderer-accessibility`. New `D/box-a11y` (python3): `snapshot`, `at X Y`, `focus`, `act --verb=V --id=ID --role=R --name=N`; limits 800 nodes, depth 14, 4 s, names 200, values 400; password nodes give no value and state `password`; `set_text` text on stdin only and refused on a password node (exit 5); stale id, role or name exits 3; unsupported exits 4; no AT-SPI exits 6; every flag `--flag=VALUE`.
- **`P/a11y.ts` (new, BC4-1, BC4-4).** `a11yArgs` whitelist (verbs, id regex, role regex, name length and NUL), `atArgs` via whole-number checks, strict `parseSnapshot` (drops malformed nodes, caps again, password value forced empty, known states only), `mergeLook` (page map first, numbers continue after it, focused window first, Chromium windows dropped when a page map exists, "not seen" line for a focused window with no tree), registry with a per-Bot `Look #k` counter, `staleLabel` ("Element [n] is now X, not Y. Take a new look."), `helperCall` (missing, ok, exit), `nativeLook` (both users in parallel, `as: 'screen'` and `as: 'bot'`; an image without the helper or a box without the user split gets "no accessibility tree on this computer", remembered so the helper is not asked again). Names and values pass `redactSecrets`.
- **`P/tool.ts`.** `look()` appends the native list after the page map. New actions `press_element`, `focus_element`, `set_text`, `select_element` (also `ACTIONS`, schema, labels, description) and optional `label`. `click_element` and `type_element` on a native element try the verb first (`press`, `set_text`) and fall back to the centre click (exit 4, old image, newline in text). Stale exit 3 and a label mismatch stop with a "take a new look" message before anything is sent or counted. `set_text` and `type_element` into a password node are refused. `prepare` classifies element actions (not `focus_element`) like clicks. Audit rows gain the element number, never the text.
- **`P/password.ts` (BC4-5).** `factsFromNode` (role table, safe default: an unlabelled pressable control is a button so it fails closed to `send`), exported `rank` and `stricter`, `nativeClickKind` (numbered element from the registry; coordinate inside a window with `a11y: true` asks `box-a11y at X Y`, any failure or `a11y: false` answer is `send`; a point in a window with no tree is "not seen"), `nativeFocusKind`, `nativePasswordGuard` (asks `focus` as the Bot; old image is clear, a box that cannot answer is unknown). `clickTarget`, `focusKind`, `passwordGuard` take the stricter of CDP and tree. `gestureOf` counts `set_text`.
- **BC4-6.** `tools.ts` DRIVES_SCREEN now also matches lowercase `atspi` and `at-spi` (`box-a11y`, `Atspi`, `pyatspi`, `gi.repository`, `dbus-send` were already there).
- **BC4-7.** `docker.ts` policy blocks `chrome://password-manager/*`; tag `DISPLAY_BOX_IMAGE` is `:4`, and every file that named `:3` (package.json, tests, docs, e2e) says `:4`.
- **Carry-overs.** m1: `tool.ts` treats middle `mouse_down`/`mouse_up` as text input (password guard first). m2: `forgetInput` (held keys, a11y registry, page-map numbers) and `forgetWindows`; `releaseHeldKeys` (keyup each, best effort) at `turnEnd`; both forgets on Bot delete and on box reset or stop. m3: `key_down`/`key_up` normalise through `MOD_ALIASES`. m4: `docker-display.ts` rejects `exec sleep click mousemove key type search` as key names.
- `pagemap.ts`: `rememberElements` also keeps names; new `elementName`, `lastElementNumber`, `forgetElements`.

### Tests

- `P/a11y.test.ts` (new, 20 tests): parse valid, malformed, truncated, caps; password value never in node, line or look; redaction; merge order and numbering; Look counter; stale label; `a11yArgs` (`--name=--help` stays data, bad verbs, ids, roles, names refused); `atArgs`; `nativeLook` for both users and for an old image or no user split; stdin-only text; `factsFromNode` and `kindOf` table (login, payment, send, unlabelled fails closed); `rank` and `stricter`; native click and password probes (error, null, `a11y:false`, 127 all fail closed or are "not seen" as designed); docker argv shape `exec -u box|chrome <box> env DISPLAY=:1 ... box-a11y`, text only on `-i`; policy list; image :4 pins (packages, one broker flag, no EXPOSE, no sudo, no group, per-user bus, no TCP).
- `P/a11y-tool.test.ts` (new, 13 tests): look text with Look number, password without value; `press_element`, `click_element`, `focus_element` argv and no centre click; `set_text` stdin only and not in audit; fallback click on exit 4, stale on exit 3; label mismatch; password node refused (and exit 5); prepare classification for login, payment, send, unlabelled, plain, focus; native coordinate click asks the box and fails closed; password guard through the tree; m1, m2, m3, m4.
- Changed: `image-bc3.test.ts` (tag `:4`, and `dbus` is no longer forbidden: the image needs `dbus-daemon`, still no system bus or service), `apple-container.test.ts`, `isolation.docker.test.ts`, `chromeimport.docker.test.ts`, `chromeimport.spec.ts` (tag strings).
- Not written: the gated `P/a11y.docker.test.ts` (no Docker daemon here, BC-3 found none; see Left). `snapshot.golden.json` regenerated with `UPDATE_GOLDEN=1`: no diff (the computer tool is not in the golden).

### Proof each test fails without the fix

See the handoff note (`audit-1219/handoff/BC-4.md`) for the exact commands, parent sha and results.

### Left out, and why

- **BC4-8 and the Docker-only facts** (role names under Xvfb, VTE text, whether the flag alone makes Chromium nodes, whether `at-spi-bus-launcher` honours the per-user runtime directory, `python3-gi` and the `box-a11y` helper itself) cannot run here: no Docker daemon, no AT-SPI, no `gi` module on this Mac. The helper was only syntax-checked (`python3 -m py_compile`). The role table in `factsFromNode` has a safe default. Owner QA lines are in the PR body.
- **Gated `a11y.docker.test.ts`**: not added (it could not be run or checked here, and an unrun test file would be unverified code). Listed as owner QA.
- Native `scroll_to`, `expand` verbs exist in the helper and the whitelist but have no tool action yet (the design lists four actions).
- `at`/`focus` walk the whole active window (800 nodes, 4 s) each time a native typing or click guard runs; fine for now, a point query is a later optimisation.

### Decisions

- Page-map elements keep their CDP path: `press_element`, `select_element`, `focus_element` and `set_text` on a page-map number behave as `click_element` or `type_element` do (centre click). Only native (accessibility) elements use the verbs.
- `type_element` and `set_text` on a native field set the text (replace), not append; text with a newline takes the key path so Enter is judged by the password and send guards.
- A numbered native element is classified from its own look; coordinates are asked live.
- Turn end drops the a11y registry (as the spec says), so a model must take a new look in a new turn; page-map numbers behave as before.
- Image tag bumped to `:4` here; the owner rebuilds with `pnpm box:build`, then Update in Settings > Computer.

## Round 2 (review BC-4-1 blocking items)

1. Guard failed open with an empty registry. password.ts: `nativeClickKind` asks the box (`at X Y` as bot and screen) when no known window covers the point; `nativeFocusKind` asks `focus` as bot when no registry. The registry only skips a point inside windows that all have no tree (and an active bot window with none). No answer (error, timeout, non-JSON) is `send`. Missing helper (old image) with no registry is clear.
2. Capped walks. box-a11y: `focus` and `at` return `truncated`; `at` tries the active window first (AT-SPI has no stacking order), fresh budget per window, truncated if any window hit a cap with no hit. Host: no node plus `truncated` is `send` (click, Enter/Space) and `unknown` for the password guard. Minor: `snapshot` walks the active window first.
- Tests: `a11y-tool.test.ts` "BC4-5" (empty registry login for click and focus, truncated cases); `a11y.test.ts` and the coordinate-click test updated (a point outside known windows is now asked, a failing box gives send). Without the fix (password.ts from ec9ad5c4b) 3 fail: tests 8, 9 and 30 (bc4r2-proof.log). With it: a11y + a11y-tool 34 pass; scoped 142 pass, 3 fail (the slots tests, failing on build).
- Not verified: the Python helper (no AT-SPI here; py_compile only). Left: gated docker test, point-query optimisation.

## Round 3 (review BC-4-2 blocking items)

1. A found container node with a truncated walk was read as clear. password.ts: new `withCap(kind, node, truncated)`: with `truncated` true the node's verdict is raised to at least `send` unless the node is itself a leaf control (entry or button, by `factsFromNode`). Used in `nativeClickKind` and `nativeFocusKind`. `nativePasswordGuard`: a found node that is not a password is `unknown` when truncated (a password node is still `password`).
   - Decision: a panel already classed `login` (name "Sign in") stays `login`, which is stricter than `send`; the review's probe expected `send` for it, so the test uses a neutral panel name.
   - Test: a11y-tool.test.ts "BC4-6" (click, focus and password guard with a capped panel; complete walk stays clear; a capped leaf entry is trusted). Without the fix (password.ts from 4900469cf) it fails (bc4r3b-proof.log); with it a11y + a11y-tool: 35 pass, 0 fail. Typecheck clean. Scoped: 143 pass, 3 fail (the slots tests, failing on build).
2. Not verified here: box-a11y helper and the image (no Docker, no AT-SPI). The PR body lists them as owner QA (section "Not verified here"); the gated a11y.docker.test.ts is still not written.
- Minor, left: `nativeClickKind` does not consult `sb.isolated` (a failing screen-user call gives `send` on non-isolated boxes: fail closed, accepted); a stale registry edge case.
