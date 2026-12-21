# Fix design: browser-shell area (PBS packages)

Read at build commit bf76608f6 from git objects only. Nothing was run. Paths: D = packages/desktop/src, R = D/renderer/src, S = packages/server/src.

Scope: 46 rows of merged-rows-3.json (19 PARTIAL, 3 DONE_RED, 24 DONE_UNTESTED; ids browser-preview-* and desktop-shell-*) and 7 T3 change items. 10 NEEDS_REAL_ACCOUNT rows go to ownerQA at the end. The repo rules from CLAUDE.md hold in every package: plugins first, no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts, shortcuts only in shared/appChords.ts, selects for known option sets, the words "Dev mode". Every fix test below fails at bf76608f6.

How the checks changed three rows (read before building):
- browser-preview-20: the check report said the switch cannot be turned on. At bf76608f6 it can. The setting `terminalBrowserShim` exists (S/plugins/boathouse-browser/index.ts:47) and `shimEnv` sets `BROWSER` or the marker (S/plugins/claude-code/browsershim.ts:12-26, used from shell.ts). Only the defaults are missing.
- browser-preview-31 and desktop-shell-42: the red test is bg-dl.names:8. BH-3 is already merged and changed the replay to send Control and Meta together (D/main/webGuard.test.ts:111). BG-DL owns whatever stays red; no package here.
- desktop-shell-27: not applicable is wrong. Chrome's Mac chord for plain paste is also Cmd+Shift+V, so it is built (PBS-7).

Ordering notes: PBS-4 stacks after PBS-3 (same relay files). PBS-11 is one line in protocol index.ts, which nearly every in-flight settings package edits, so it is split off to keep the others unblocked.

---

### PBS-1: Browser tab management, opener rules and the native tab menu (Chrome order, Reading List, Copy Links)

PLAN.md addition (item A): the native tab menu is built once, here, in Chrome's item order including Reading List and Copy Links (chrome-behavior-049, taken from PCB-8). PCB-8 waits for this package. After PRC-2, put the WebTab changes in `components/webtab/menu.ts`, not in WebTab.tsx (the same applies to every package that lists a webtab module in plan.json).

Rows: browser-preview-22, browser-preview-24, desktop-shell-24.

Sub-items:
- BP-22 Close all: build (T3 has it, ours has Close, Close others, Close to the right only). Pinned tabs stay.
- BP-22 Duplicate keeps state: build. `duplicate` (R/components/BrowserStrip.tsx:273 and R/lib/webTab.ts) copies URL and profile only; it must also carry zoom level, device-bar viewport and appearance override.
- BP-24 closing a tab opened from a page returns to its opener: build (R/lib/stage.ts keeps `opener` only to place the tab; the close reducer picks the most recent item). Chrome does the same, so Chrome and T3 agree.
- BP-24 a form POSTed to a new tab keeps its body: build. `popupDecision` (D/main/webGuard.ts) returns only a url. Carry Electron's `postBody` and `referrer` from the window-open details through `web:open` to the new guest, which loads with `postData`. Spike first (DECISIONS reason 5) with a throwaway page form on a local port; if a guest cannot take postData, open the tab through a one-shot main-side `loadURL`.
- DS-24 the tab context menu is a hand-built div (R/components/BrowserStrip.tsx:396-461). Convert it to the shared `ContextMenu` so it goes native through `showNativeMenu` (D/main/nativeMenu.ts). NM-E (NM-025) rewrites `ui/Menu.tsx` and names `browser-tab-menu` in its acceptance but does not list BrowserStrip's own div menu, so this package builds the conversion after NM-E merges. Keyboard open (Shift+F10) selects the first item.
- Already built, kept: Duplicate, Close, Close others, Close to the right, reopen (stage reducer), ask before closing a Bot-driven tab (R/lib/closeItem.ts).

Files: R/components/BrowserStrip.tsx, R/lib/webTab.ts, R/lib/browserTabs.ts, R/lib/stage.ts, (revision 2: WebTab.tsx struck, webtab modules per plan.json), D/main/popups.ts, D/main/webGuard.ts, D/test/browserTabs.test.ts, D/test/stage.test.ts, D/main/webGuard.test.ts, D/test/nativeMenu.test.ts, new D/test/webTabState.test.ts.

Tests (each fails at bf76608f6):
- browserTabs.test.ts: `tabsToClose(ids, id, 'all', pinned)` returns every unpinned id.
- stage.test.ts: closing a tab that has `opener` focuses the opener even when another tab is more recent; falls back to the most recent when the opener is gone.
- webTabState.test.ts: the duplicate helper copies zoom, viewport and appearance (profile too).
- webGuard.test.ts: `popupDecision` for a POST disposition returns the body and content type, never for a cross-origin redirect.
- nativeMenu.test.ts: the tab menu entries (split, pin, mute, duplicate, close family) build as a native menu model with checks and disabled states, and the chosen id comes back.

Blocking review items: a POST body replayed to a different origin than the form action; a tab menu still drawn as a div on macOS; focus-on-close not following the opener; Close all closing pinned tabs; feature code added to a core file.

waitsFor: QF-C1, NM-D1, NM-S1 (popups.ts, WebTab.tsx), NM-E, NM-K (BrowserStrip.tsx and the menu rewrite), NM-S2 (webGuard.ts), NM-J2 (WebTab.tsx).

### PBS-2: New-tab Recently used list and loading bar

PLAN.md split (item B): this package keeps the New-tab Recently used list (row browser-preview-04) and the loading bar (browser-preview-02; `webtab/loading.ts`, NewTabPage.tsx, openBox.ts, WebToolbar.tsx, chromeOwner files, e2e fix-newtab-page). PDF pages and terminal-opened pages (browser-preview-20, -21; htmlPage files, htmlPages.ts, htmlScope.ts, TermView.tsx, boathouse-browser/index.ts, browsershim.ts, e2e feat-html-files-as-pages) moved to PBS-12.

Rows (revision 1: rows 20 and 21 and the BP-20 and BP-21 build items below are PBS-12's; they are kept here only as reference and must not be built here): browser-preview-04, browser-preview-02 (loading bar only; its tests are PBS-T1).

Sub-items:
- BP-04 "Recently used": build. Up to 8 pages with favicon, title, relative time and a remove button, from the owner's per-Bot history (D/main/chromeOwner.ts already files visits under the Bot). With a Bot the page shows that Bot's pages only, as `tabModel` already scopes everything. openBox.test.ts:125 asserts "no Recent"; change it on purpose.
- BP-04 "No preview yet" hint when there are neither recent pages nor local servers: build. Empty-state Local servers rows get tests.
- BP-04 Most visited tiles, Favorites, Library, Local servers with Stop (NewTabPage.tsx:85,192): already built.
- BP-02 loading progress bar under the toolbar: build with NM-B2's Progress primitive (NM-B2 has not merged; if it is late, use the existing capsule bar and swap later).
- BP-21 PDF half: build. Workspace PDF links (Library, attachment, project files) go to the doc viewer today; only a Finder drop of a PDF reaches a browser tab (D/shared/htmlPage.ts:18 `isDropPageName`). Spike first (reason 5): does Chromium's PDF viewer render inside the sandboxed guest of D/main/htmlPages.ts (htmlPage.ts:17 says unverified)? If yes, serve the file through the scoped `html-page` scheme as a browser file tab. If no, keep the doc viewer and say so in the PR.
- BP-20 terminal-opened pages: the switch and wiring exist. Build the two defaults: on for terminals on a Linux server and on linked computers (headless remote hosts, as T3), off for a local Mac terminal; and an OSC-opened page follows the "Open links in" setting (browser-preview-19: in-app tab or system browser).

Files: R/components/NewTabPage.tsx, R/lib/openBox.ts, D/test/openBox.test.ts, R/components/WebToolbar.tsx, (revision 2: WebTab.tsx struck, webtab modules per plan.json), R/components/useChatLinks.ts, R/lib/htmlPage.ts, D/shared/htmlPage.ts, D/main/htmlPages.ts, D/main/htmlScope.ts, D/test/htmlScope.test.ts, D/main/chromeOwner.ts, D/main/chromeOwnerLogic.ts, R/plugins/coding/TermView.tsx, S/plugins/boathouse-browser/index.ts, S/plugins/claude-code/browsershim.ts and its test, e2e/pr/fix-newtab-page.spec.ts, e2e/pr/feat-html-files-as-pages.spec.ts.

Tests: openBox.test.ts (a Recently used section with age and remove; hint when empty; Bot scope shows only that Bot's rows); chromeOwnerLogic test for remove-one (forget) scoped to a Bot; htmlScope.test.ts (a library PDF is served inside the folder scope only, never outside); a pure `isPageLoading` to bar-state test; browsershim.test.ts (default on for remote, off for local darwin; marker only when on); TermView OSC handler test (honours openLinksIn); e2e: a PDF link opens a tab (or the recorded fallback).

Blocking review items: a PDF served outside the library scope; the Bot-scoped page showing owner history; the shim turned on for a local macOS terminal; hard-coded colours or blur (use ui primitives and tokens).

waitsFor: QF-C1 (WebToolbar.tsx, WebTab.tsx, htmlPage.ts, htmlPages.ts), QF-M (boathouse-browser/index.ts), GP-6a (openBox.ts, NewTabPage.tsx), NM-B2 (progress bar), NM-J2 (NewTabPage.tsx, WebTab.tsx).

### PBS-3: Bot browser snapshot network entries, status visibility and usage rule

Rows: browser-preview-41, browser-preview-48, browser-preview-49.

Sub-items:
- BP-41 network entries: build. No `Network.*` is used anywhere in S/plugins/boathouse-browser or D/main/botRelayShim.ts. Collect the last 100 requests per tab in the relay shim (method, origin and path without query, status, type, duration; no headers, no bodies) and return them from a new `network` action and from `status`.
- BP-41 visible text: raise `GET_TEXT` from 6000 to 20000 characters (S/plugins/boathouse-browser/session.ts:21), still paged.
- BP-41 full-resolution screenshot: build a `save` option that writes the PNG to the Bot's browser-artifacts folder (the retention from browser-preview-55 applies) and returns the path; the inline image stays capped at 1280 px.
- BP-49 `status` reports whether the tab is visible and why not (background tab, window hidden, minimized or covered).
- BP-48 usage rules in the tool text and the orchestration guide: use the browser only when asked; close the tabs you opened. Text lives in the plugin (tool.ts description, line 251), never in prompt.ts.
- BP-48 red tests: "a session whose Bot has the browser tool off ..." (bg-sv2.names:6) is BG-SV2's; "global disable also works for built-ins" (bg-sv3.names:9) is BG-SV3's. This package must not touch them. The off-switch behaviour itself is not changed here.
- Already built, kept: read_page with refs and snapshotId, find, console, upload, dialogs, tabs, MAX_TABS LRU (tool.ts:529-634).

Files: S/plugins/boathouse-browser/tool.ts, session.ts, steps.ts, tool.test.ts, slim.test.ts, parity.test.ts, D/main/botRelayShim.ts, D/main/botRelayShim.test.ts, protocol/src/botRelay.ts.

Tests: botRelayShim.test.ts (network ring buffer is bounded, drops query strings and headers, per tab); tool.test.ts (`network` action exists and is own-tab or readable per policy; the description holds both usage rules); slim.test.ts (get_text cap 20000, paging; save returns a path inside the artifacts folder and nothing outside); parity.test.ts (status carries visible and a reason).

Blocking review items: a request URL query or header leaking into the tool result (taint and secrets); unbounded buffers; usage-rule text added to a core file; a change to the off-switch tests owned by BG-SV2 and BG-SV3.

waitsFor: MA-4 (edits boathouse-browser/tool.ts for the vision requirement). No in-flight package changes these files.

### PBS-4: Bot browser editors inside out-of-process iframes

Drift: terminal-desktop:f108796404. Also the "including cross-site iframes" clause of browser-preview-49.

Confirmed gap: the relay refuses `Target.setAutoAttach` (botRelayShim.test.ts:60) and session.ts:281-305 reads each frame's accessibility tree through the top session, so a cross-process iframe is "unread" and its editor never gets a ref. Same-process iframes already work.

Build:
- Allow flattened auto-attach only for iframe targets under the Bot's own tab; refuse pages, workers and other tabs.
- Track the iframe sessions, apply focus emulation to each, merge their accessibility trees into the snapshot with refs scoped to the snapshotId.
- Type into a rich-text editor on the frame's own session; on replace, select the editing host first.
- Spike first (reason 5): a hidden tab with a cross-origin contenteditable iframe on two throwaway local ports.

Files: D/main/botRelayShim.ts, D/main/botRelay.ts, protocol/src/botRelay.ts, S/plugins/boathouse-browser/session.ts, steps.ts, D/main/botRelayShim.test.ts, S/plugins/boathouse-browser/relay.test.ts, new e2e/pr/feat-bot-iframe-editor.spec.ts.

Tests: botRelayShim.test.ts (setAutoAttach is allowed for an iframe child of the tab and refused for any other target; focus emulation is set on each frame session); session tests (a cross-process frame's tree appears with refs; a stale snapshotId is refused); e2e (hidden tab, rich-text iframe, type and replace).

Blocking review items: the Bot reaching a target outside its own tab; refs usable across snapshots; typing into password fields (existing refusal must hold in frames); taint not applied to frame text.

waitsFor: PBS-3 (same relay files), MA-4. No in-flight package changes these files.

### PBS-5: Picked-element source stack, data favicons and MCP App full-screen and views

Rows: browser-preview-37, browser-preview-54. Drift: terminal-desktop:84f3cbc994.

Sub-items:
- BP-37 add the column and a bounded component stack (up to 6 ancestors, each name, file, line, column) to `PickedElement.component` (D/shared/pickElement.ts:15-18, reader `reactJs`). Bounds and sanitising stay in `boundComponent`.
- 84f3cbc994 favicons: accept `data:image/*` icons whose base64 is wrapped or has whitespace or a fragment: normalise, validate, 64 KB cap, then the existing per-origin cache (D/main/favicon.ts `firstFavicon`, `faviconSourceOk`; wiring in web.ts:139).
- BP-54 full-screen mode: build. `displayMode` and `availableDisplayModes` are inline only (R/plugins/mcp/host.ts:20-21, McpAppCard.tsx:19). Add `fullscreen` (overlay inside the app window, Esc leaves) and answer the view's display-mode request.
- BP-54 file save from a view: build, with an owner approval card, then the native save dialog; name sanitised, size capped.
- BP-54 inline apps, approval for non-read-only tool calls, ui/message: already built (mcp-apps.test.ts:158-258).

Files: D/shared/pickElement.ts, D/test/pickElement.test.ts, (revision 2: main/web.ts struck, the pick reader and favicon hook are webparts modules per plan.json), D/main/favicon.ts, D/main/favicon.test.ts, R/plugins/mcp/McpAppCard.tsx, R/plugins/mcp/host.ts, D/test/mcpHost.test.ts, S/plugins/mcp/app.ts, S/plugins/mcp/approutes.ts, S/mcp-apps.test.ts.

Tests: pickElement.test.ts (column kept, stack bounded to 6, hostile strings bounded); favicon.test.ts (wrapped base64, whitespace, fragment, bad base64, non-image type, over 64 KB, `http` still fine, `javascript:` refused); mcpHost.test.ts (availableDisplayModes includes fullscreen; a request switches mode and Esc returns); mcp-apps.test.ts (file save asks approval; name and size rules; refused with no desktop).

Blocking review items: an SVG data icon executed rather than drawn as an image; a view saving a file without the card; fullscreen escaping the app window.

waitsFor: QF-C1 (web.ts, app.ts, approutes.ts, mcp-apps.test.ts), NM-S1 (McpAppCard.tsx), NM-S2 and NM-J2 (web.ts).

### PBS-6: moved to PCO-21

PLAN.md (item A, duplicate): read-aloud text (paths, code-host links, hard line breaks, iOS Talk.swift; drift keys mobile:2f5ad6d58b, shared:75a0add4f1 88d03ce99a, web-a:1328ce0d33) is built in PCO-21 together with the read-aloud navigation items, so there is one text pipeline. Build nothing from the text below; it is kept as the specification PCO-21 uses.

Drift: mobile:2f5ad6d58b, shared:75a0add4f1 88d03ce99a, web-a:1328ce0d33.

Confirmed at bf76608f6: `domTextMap` walks text nodes only (R/lib/readAloudText.ts:14), so a `<br>` between two text nodes adds no separator ("line oneline two"); `speakable` (R/lib/readAloud.ts:32-39) keeps bare URLs whole with percent escapes and drops link targets; bare paths are read literally; the iOS twin `Talk.plain` (Talk.swift:156-166) does the same.

Build:
- 1328ce0d33: walk elements as well; a BR (not inside the skip set) puts a newline before the next text node.
- Spoken projection: the spoken string may differ from the displayed text, with an offset table so word boundary events still highlight the right words. Use it for: a bare file path read as its file name; GitHub and GitLab blob, pull request, issue and commit links read as "name in repo" with decoded names; reference file links read by their decoded file name.
- iOS: the same rules in `Talk.plain`.

Files: R/lib/readAloud.ts, R/lib/readAloudText.ts, D/test/readAloudText.test.ts, new D/test/readAloudSpeak.test.ts, ios/BoathouseKit/Sources/BoathouseKit/Talk.swift and its Swift test.

Tests: br cases (raw `<br>`, markdown hard break, BR inside code skipped, highlight indexes stay aligned); spoken forms for paths and code-host URLs with spaces, unicode and percent escapes; the offset table maps a boundary index back to display text; Swift test for `plain`.

Blocking review items: highlight drifting off the spoken word after a projection; code blocks read aloud; URLs with credentials echoed.

waitsFor: none (no in-flight or not-started package plans these files).

### PBS-7: Whole-app zoom, area focus memory and Paste as Text

PLAN.md addition (item A): this package is the single owner of the F6 area focus memory; the row threads-projects-50 (focus memory) moved here from PAT-14.

Rows: desktop-shell-04, desktop-shell-22, desktop-shell-27.

Sub-items:
- DS-04 build. Cmd+=, Cmd+-, Cmd+0 and Ctrl+wheel zoom the app UI in 0.5-level steps through the main window's webContents zoom level, persisted, copied to pop-outs, with traffic lights re-centred. Context-sensitive per DECISIONS: with a web tab focused, Chrome's meaning wins (the page's zoom, as now); everywhere else the app zooms. The View menu items (appMenu.ts:153) act on the page tab only when one is front, otherwise on the app. The Text size setting (CSS zoom 0.93, 1, 1.07; R/lib/appearance.ts:15) stays and multiplies. Guest tabs keep their own zoom. Compatible with NM-D1's pinch guard (it blocks pinch only).
- DS-22 build: each area remembers its last focused control, hidden areas are skipped, the areas include the composer, and in Settings F6 cycles the section list and the content. Works from inside terminals and focused pages (forwarded keys exist). F6, Shift+F6, F2 rename and Shift+F10 menus are already built (R/lib/keyRules.ts:20,31,38).
- DS-27 build: Edit menu "Paste as Text" with Cmd+Shift+V (Chrome's Mac chord, registerAccelerator false), next to the existing Paste and Match Style role (Option+Shift+Cmd+V). In the composer, Cmd+Shift+V stays "paste inline and skip the secret check" (Composer.tsx:702); text pasted that way is plain text, so the two meanings agree. Spike first: confirm a plain field receives plain text from Cmd+Shift+V without the menu accelerator.

Files: D/main/appMenu.ts, D/shared/appChords.ts (new zoom chord ids, the single home), D/shared/keybindings.ts, R/lib/keyRules.ts, R/lib/appearance.ts, R/components/KeyNav.tsx, D/main/window.ts, D/main/ipc.ts, D/main/popout.ts, D/main/webGuard.ts, (revision 2: WebTab.tsx struck, webtab modules per plan.json), tests D/test/appChords.test.ts, appMenu.test.ts, keybindings.test.ts, new D/test/appZoom.test.ts.

Tests: appZoom.test.ts (step, clamp, persist, pop-out copy, level to traffic-light offset); appChords.test.ts (zoom ids exist once; `forwardsKey` still sends the keys to a web page); appMenu.test.ts (zoom items target app or page by state; Paste as Text item present with its accelerator); keyRules test for `cycleArea` (memory, skip hidden, Settings cycle).

Blocking review items: a chord defined outside appChords.ts; zoom keys stolen from a focused web page; the composer's paste-inline behaviour changed; text-size and zoom double-scaling the title bar.

waitsFor: GP-1, GP-5, KB-1 (appMenu.ts and tests, keybindings.ts), NM-D1, NM-S1 (appearance.ts, window.ts, ipc.ts, popout.ts), QF-C1 (window.ts, ipc.ts, WebTab.tsx), QF-H (ipc.ts), NM-E, NM-I2 (ipc.ts), NM-G2, NM-D2 (window.ts), NM-S2 (webGuard.ts).

### PBS-8: Right-panel Linked items and thread surfaces, window-aware toasts

Rows: desktop-shell-11, desktop-shell-51.

Sub-items:
- DS-11 "Linked items" surface: build. It exists only as a Details section (R/plugins/claude-code/tab/Details.tsx:244, LinkedIssues.tsx). Register it with `registerPanelSurface` (claude-code/tab/surfaces.ts) and a tab kind.
- DS-11 "Side chat or other thread" surface: build. SideChat is hosted inside the session tab (CodeSessionTab.tsx:464); add a panel surface that opens a side chat or another session as a tab, with an unavailable reason when none exists.
- DS-11 "a linked machine's thread": build against fakes, labelled unverified (DECISIONS item 3), same surface with a machine picker.
- DS-11 "why unavailable" reasons exist (surfaces.ts `unavailable`); the Pull request row is Dev-mode gated at bf76608f6 and GP-5 removes that. Not this package.
- DS-11 Android device tab: not applicable (listed below).
- DS-51 toasts: build per-thread stacking (a toast tagged with its Bot or session shows with that thread and is held while another is in front; errors always show, named), long error text unclamped (the 3-line clamp stays for info toasts, toast.tsx:33), and the countdown pauses while the window is hidden and resumes with the time left. Toasts raised before mount already show (sileo store).

Files: R/plugins/claude-code/tab/surfaces.ts, SideChat.tsx, LinkedIssues.tsx, tabKinds (R/lib/tabKinds.ts, R/components/tabKinds.tsx only via the register call), D/test/panelSurfaces.test.ts, R/lib/toast.tsx, toastDedupe.ts, chatToasts.ts, styles.css (toast rules), D/test/chatToasts.test.ts, D/test/toastDedupe.test.ts, new D/test/toastClock.test.ts.

Tests: panelSurfaces.test.ts (rows for linked, side and thread with reasons); toastClock.test.ts (pause on hidden, resume with remaining time, per-thread hold and release, errors never held); toastText.test.ts (error body not clamped).

Blocking review items: Stage core edited instead of a registered kind; toast timers leaking after dismissal; hard-coded colours in the toast CSS.

waitsFor: GP-5 (surfaces.ts, panelSurfaces.test.ts), BG-DD (toast.tsx, styles.css), NM-S1 (styles.css), NM-H2 (toast.tsx, toastText.ts, toast CSS), NM-S2 (styles.css).

### PBS-9: Updater late-progress race and SnapShot modifier-pair shortcut

Rows: desktop-shell-38. Drift: terminal-desktop:56a56d7a27, terminal-desktop:fa1236bb44 (not applicable, below).

Sub-items:
- 56a56d7a27 build: in `reduce` (D/main/updaterLogic.ts:42) ignore `download-progress` and download-lost once the phase is `ready` (a stray event hides Restart today); serialise progress and `update-downloaded` through one queue in updater.ts, and give `downloadUpdate` (updater.ts:69-72) a cancellation token if a retry can overlap.
- DS-38 modifier-pair shortcut: build. The "not possible" note is wrong: the repo already listens for modifier flags with a native helper (native/ptt/main.swift event tap, native/act/main.swift flagsChanged monitor). Add a listen-only mode to native/snap/main.swift that prints one line per pair press; `validateSnapShotPatch` accepts a pair (Shift, Command, Control, Option) next to the chord form. It needs the Input Monitoring grant, so it ships labelled unverified until a device check.
- DS-38 availability check and pause while recording a new shortcut: build (the settings field says whether the shortcut is free and pauses the live shortcut while recording; only a register conflict is reported today, snapShot.ts:94).
- DS-38 default stays the chord (T3's default is both Shift keys). Judgement call for the main session: a both-Shift default fires on ordinary typing, so the pair is selectable but not the default.
- DS-38 sound, flash, animation toggles: already built (snapShotLogic.ts, SettingsSnapShots.tsx:48).

Files: D/main/updaterLogic.ts, updater.ts, D/test/updaterLogic.test.ts, D/main/snapShot.ts, snapShotLogic.ts, snapBin.ts, R/lib/snapShot.ts, R/pages/SettingsSnapShots.tsx, D/test/snapShot.test.ts, packages/desktop/native/snap/main.swift. No settings registry change: the pair is stored in the existing shortcut string.

Tests: updaterLogic.test.ts (progress after `ready` keeps phase `ready`; progress after `error` does not revive downloading); an updater test with a fake emitter (progress then downloaded in either order ends `ready`); snapShot.test.ts (pair validation accepts Shift+Shift and rejects a lone key, the helper line parser, availability message, pause and resume).

Blocking review items: the helper reading keys other than modifier flags; a global shortcut left registered while recording; Restart hidden after a late progress event.

waitsFor: NM-D1, NM-S1 (snapShot.ts), QF-F1 (updater.ts).

### PBS-10: Browser tabs on the phone: per-tab owner share and viewport size

Rows: browser-preview-01 (phone half), browser-preview-13 (other-client visibility).

Sub-items:
- BP-01 owner tabs streamed to the phone: build, off by default, per tab. A "Show this tab on my phone" item in the tab menu starts a read-only feed of that one owner tab through the existing view feed (S/plugins/boathouse-browser/view.ts, phonepeek.ts); it ends when the tab closes, and needs the existing `phoneWatch` switch and a paired phone. Input needs the existing phone-control grant. Bot tabs already stream (P77).
- BP-13 the feed carries the viewport (width, height, device preset) so the phone letterboxes to the owner's or the Bot's size; the iOS view reads it.
- Built against fakes; labelled unverified in Settings and the PR (DECISIONS item 3). iOS Simulator build only, never a device.

Files: S/plugins/boathouse-browser/view.ts, phonepeek.ts, phonegate.ts, view.test.ts, phonegate.test.ts, index.ts (copy only), (revision 2: main/web.ts struck, the capture hook is a webparts module per plan.json), R/lib/webBar.ts (menu item), ios/Boathouse/Views/Work/BrowserWatchView.swift, BoathouseKit decoding test.

Tests: view.test.ts (an owner feed needs the per-tab share plus `phoneWatch` plus a paired phone; closes with the tab; read-only until control is granted; meta carries size); phonegate.test.ts (a phone cannot request an owner tab that was not shared); Swift decoding test for the size meta.

Blocking review items: any owner tab reachable without the explicit per-tab share; frames of password fields or private (Private profile) tabs ever sent; a feed surviving the tab.

waitsFor: QF-C1 (web.ts), QF-F1 (view.ts, view.test.ts), QF-M (boathouse-browser/index.ts), NM-S2, NM-J2 (web.ts).

### PBS-11: Auto-show floating preview defaults to on, as in T3

Rows: browser-preview-32 (default only; tests are PBS-T2).

`autoFloatPreview` defaults to false (protocol/src/index.ts:754); P89-full.md recorded that choice but no DECISIONS line backs it, and T3's default is on. One-line default change in its own commit, plus a settings default test. This is a product-default call: the main session may decline it and drop the package; existing owners who saved a value keep it.

Revision 2 (review plan N3): flipping the protocol default alone does nothing. `SettingsStore.get()` in packages/server/src/settings.ts builds each value from the STORED object `s`, which is not merged with defaults first, and line 454 reads `autoFloatPreview: s.autoFloatPreview === true`, so a fresh install (no stored key) still gets false and a stored false cannot be told from an absent key. So the package also changes that one line to `s.autoFloatPreview !== false` in `server/src/settings.ts` (a per-key normaliser; PRC-4 adds the `normalize` slot for new keys, but this is an existing key, so it is a one-line edit of the existing line), and its test goes through `SettingsStore.get()`: an empty store returns true, a stored false returns false, a stored true returns true (the first fails on the parent; a test against `DEFAULT_SETTINGS` alone would prove nothing and is not accepted). settings.ts is in the files, so the tool gates the package on MA-3, NM-D1 and NM-S1, and it waits for PRC-4 so PRC-4's get() restructure lands first.

Revision 3 (review gp-co-3 B2, plan-3 B2): flipping an existing default is the one change PRC-4's standing baseline test does not allow by itself. This package adds ONE entry to the `intended` map of `packages/protocol/src/settingsKeys.baseline.json` in its own commit: `autoFloatPreview` with `was` false, `default` true, `getWas` and `getNow` (the `SettingsStore.get()` value on the fixture's stored object before and after the line-454 change), `by` PBS-11, `reason` browser-preview-32. The standing suite accepts exactly that entry and compares every other key for equality. The fixture is in this package's files and the package waits for PRC-4.

Files: packages/protocol/src/index.ts (default), packages/protocol/src/settingsKeys.baseline.json (the `intended` entry, revision 3), packages/server/src/settings.ts (the line-454 normaliser, revision 2), R/components/Stage.tsx, R/components/BotWebHost.tsx (read only, unchanged logic), R/plugins/chromeimport/BrowserSettings.tsx (copy), the settings defaults test.

Tests: through `SettingsStore.get()`, the value is true for a fresh install and an explicit false is kept (revision 2); Stage floats a Bot-opened preview tab by default.

Blocking review items: a stored `false` overwritten.

waitsFor: GP-2, INT-1, INT-2, MA-3, NM-D1, NM-S1, QF-C1, QF-E2, QF-F1, QF-M (all edit protocol/src/index.ts or Stage.tsx or BotWebHost.tsx).

---

### PBS-12: PDF pages and terminal-opened pages

Split from PBS-2 (PLAN.md item B). Kind fix, size M. Rows browser-preview-20 (terminal page opens; the setting and shim wiring already exist) and browser-preview-21 (the PDF half; the HTML half exists).
Build: the PDF half of "open as a page" (a PDF file opens in an owner browser tab through the sandboxed path, same CSP rules as HTML pages; spike first, reason 5, as BP-21 in the PBS-2 text above) and terminal-opened pages. The sandboxed HTML path (`htmlPages.ts`, `htmlScope.ts`) is not loosened; raw file: pages stay refused.
Revision 1 (review bs-at item 5), the two BP-20 builds copied here from PBS-2 (they were dropped by the split; the row's remaining gap is "no always-on for headless remote hosts"): (1) the default of `terminalBrowserShim` is on for terminals on a Linux server and on linked computers (headless remote hosts, as T3) and off for a local darwin terminal; today the setting defaults to `off` (S/plugins/boathouse-browser/index.ts:47) and `shimOn` is false unless it is `'on'` (CC/browsershim.ts:10); the marker (`BROWSER` shim env) is set only when the shim is on. Revision 2 (review bs-at N1): the old build (2), "a page opened by an OSC link in the terminal follows the 'Open links in' setting in the TermView OSC handler", is STRUCK: it already exists at bf76608f6. TermView.tsx:210 calls `pageRef.current`, which is `onOpenPage` from TermPane.tsx:70, `openUrl(u, false)`; TermPane.tsx:44-48 emits `open-link`; useChatLinks.ts:13-20 leaves the click to the system browser when `openLinksIn` is `system` and opens a tab otherwise. A `termOsc.test.ts` would pass on the parent (rule F4) and the right file is TermPane.tsx, not TermView.tsx. The behaviour is tested once, in PBS-T1 (BP-19), which lists TermPane.tsx. TermView.tsx and termOsc.test.ts are removed from this package. Because the default changes, the select description at boathouse-browser/index.ts:47 ("Off (default): ...") is reworded (a changed English string, rule F3: 10 locales).
Files: R/components/useChatLinks.ts, R/lib/htmlPage.ts, D/shared/htmlPage.ts, D/main/htmlPages.ts, D/main/htmlScope.ts, S/plugins/boathouse-browser/index.ts, CC/browsershim.ts, CC/browsershim.test.ts (new or extended), e2e feat-html-files-as-pages.spec.ts.
Tests (fail on bf76608f6): htmlScope tests extended for a PDF; browsershim.test.ts "the default is on for a Linux server and for a linked computer, off for a local darwin terminal" and "the marker is set only when the shim is on". (Revision 1 removed the old line "a terminal link opens in a browser tab only with the setting on", which contradicted a remote default of on. Revision 2 removed the termOsc test, see above.)
Blocking review items: a loosened HTML scope; a file: URL reaching a tab.
waitsFor: GP-6a, NM-J2.

### PBS-T1: Browser page behaviour tests (test, M)

Rows: browser-preview-02, browser-preview-12, browser-preview-14, browser-preview-19, browser-preview-23, browser-preview-25, browser-preview-29.

Writes the missing tests; where a test shows the behaviour incomplete, the package builds the missing part.
- BP-02: renderer tests for back, forward, reload to stop swap, select-on-focus and Esc revert (AddressBar.tsx:87, AddressSuggest.tsx:153); e2e that presses back, forward, reload, stop (feat-browser-tabs.spec.ts never does). The loading bar is built in PBS-2 and tested there.
- BP-12 appearance override (D/main/web.ts:371-377 webAppearance, webBar.ts:63, BrowserSettings.tsx:141): the system, light and dark mapping, per-tab state, the default setting.
- BP-14 hard reload, clear cookies and site data, clear cache (sitePermsMain.ts:126-127, BrowserStrip.tsx:283,454-455): profile-aware, Private never touches Default, with a fake session.
- BP-19 "Open links in": extract the decision from useChatLinks.ts:13 to a pure function; test the setting, Alt and middle-click flip, and terminal links (TermPane.tsx:44-48 emits `open-link`, :70 `openUrl(u, false)`; TermView.tsx:210 OSC calls it). Revision 2 (review bs-at N1): this is the ONLY owner of "an OSC-opened terminal page follows openLinksIn" (PBS-12's duplicate build was struck); the behaviour exists at the parent, so the test passes there and builds nothing unless it exposes a gap.
- BP-23 tab audio: the mute state machine (media-started-playing, speaker button, site mute). If a test shows mute is lost on reload where T3 keeps it, build the per-site persistence.
- BP-25 beforeunload Leave and Stay (pageDialogs.ts:22-30) and the app-link prompt (pageDialogs.ts:51-78) with a fake WebContents; certProceed.test.ts is already real.
- BP-29 load failure: extract the failure-reason table (WebTab.tsx:102-110) to a pure module and test each Chromium error code, the Reload action and the card; e2e with a closed local port.

Files: new D/test/webNavUi.test.ts, webAppearance.test.ts, siteData.test.ts, linkTarget.test.ts, tabAudio.test.ts, loadFail.test.ts; D/test/pageDialogs.test.ts, D/test/webNav.test.ts; D/main/pageDialogs.ts; R/components/WebTab.tsx, BrowserStrip.tsx, useChatLinks.ts; R/lib/webBar.ts; R/plugins/claude-code/tab/TermPane.tsx (revision 2, BP-19); e2e/pr/feat-browser-tabs.spec.ts.

Blocking review items: a test that only restates the code; a deleted or weakened existing test; behaviour changed without a failing test first.

waitsFor: QF-C1, NM-D1, NM-S1 (pageDialogs.ts, WebTab.tsx), NM-E (pageDialogs.ts), NM-J2 (WebTab.tsx), NM-K (BrowserStrip.tsx), PBS-2 for the loading bar.

### PBS-T2: Capture, recording, floating preview and annotation dictation tests (test, M)

Rows: browser-preview-32, browser-preview-34, browser-preview-35, browser-preview-39, browser-preview-46, browser-preview-55.

- BP-32: float state, dock, close, auto-float (BotWebHost.tsx:194, Stage.tsx:156), keeping clear of the composer, beyond floatGeometry.test.ts.
- BP-34: `webCapture` (D/main/web.ts:356) file naming and the toast actions (Reveal, Copy path, Attach), with a fake page.
- BP-35: recorder flow with a fake MediaRecorder: MP4 or WebM pick, 30 or 60 fps, password fields excluded (webRecording.ts:39-40), 50 MiB cap, save and attach.
- BP-46: the tool handler (`recording_start`, `recording_stop`, tool.ts:541) end to end against the shim; own-Bot-only check.
- BP-55: retention prunes PNG, MP4 and WebM after `browserArtifactsAfterDays` (default 30, max 365), never a file the owner opened.
- BP-39: the annotation comment box takes dictated text (PickOverlay.tsx:5,10) with a fake dictation bus; T3 also shows level bars and an in-place stop, so build those if missing.

Files: new D/test/floatPreview.test.ts, webCapture.test.ts, tabRecorderFlow.test.ts, captureRetention.test.ts, annotateDictation.test.ts; D/test/floatGeometry.test.ts, D/test/recording.test.ts, D/main/botRelayShim.test.ts; R/lib/floatPreview.ts, R/components/FloatingPreview.tsx, R/lib/tabRecorder.ts, D/main/webRecording.ts, D/main/web.ts, R/components/PickOverlay.tsx, S/plugins/boathouse-browser/tool.ts.

Blocking review items: retention deleting anything outside the artifacts folder; recording capturing a password field; tests using the real clock without injection.

waitsFor: QF-C1 (web.ts), NM-S1 (BotWebHost.tsx, tabRecorder.ts), NM-S2, NM-J2 (web.ts), NM-B2, MA-4 (tool.ts), PBS-11 (default).

### PBS-13: Desktop shell fixes: pickers, login-shell PATH import

Revision 1 (review bs-at item 6): split out of PBS-T3b, which built four features in a test package. Kind fix, size M. Revision 2 (review bs-at N2): rows are desktop-shell-33 (pickers) and desktop-shell-43 (login-shell PATH import half) ONLY. desktop-shell-34 (locale hand-off) is out: its build gap does not exist (the `language` setting defaults to `'system'` at protocol index.ts:243-244 and :717; renderer context.tsx:218 runs `resolveLocale(settings.language, navigator.languages)`; shared/i18n.ts:56 and i18n.test.ts:5 cover it; `systemLook()` already passes the OS locale, systemPrefs.ts:16-20), and the row's own evidence says only the tests are missing. PBS-T3b owns row 34 and writes the theme-map and locale pass-through tests; if a test shows a gap it builds it there (rule F4 for test packages). The DS-33 and DS-43 bullets of the PBS-T3a section below are the specification of the BUILD parts only.
Build: (1) the folder picker gets a default path (last used), a native image picker for a project icon and a multi-file JSON picker for VS Code themes (start in ~/.vscode/extensions, 256 KB per file); the picker returns data only, never a path to read later; renderer callers: the theme import UI (R/components/ThemeSources.tsx, ThemeEditor.tsx) and the project icon control (R/plugins/claude-code/ReposSettings.tsx, held by QF-M); (2) the login-shell PATH import for the packaged server and daemon (new main/shellEnv.ts: read once, timeout, merge PATH only, never other variables, never rc-file secrets).
Files: D/main/ipc.ts, D/preload/index.ts, D/main/paths.ts, D/main/server.ts, D/main/shellEnv.ts (new), R/components/ThemeSources.tsx, R/components/ThemeEditor.tsx, R/plugins/claude-code/ReposSettings.tsx, and tests beside them (fake shell, fake picker, no real rc files). (systemPrefs.ts removed in revision 2.)
Tests (fail on bf76608f6): the picker returns data and never a path; the default path is the last used; shellEnv merges PATH only and times out. Passes on the parent, so NOT a test of this package (it is in PBS-T3b): "client-only mode starts no local server" (local-settings.ts:38, server.ts:213-220 and workspace.ts:21 `remoteOnly` already do it) and "a locale follows the system language".
Blocking review: the import copying secrets from rc files; a picker returning file contents the renderer could not otherwise read; tests that use the owner's real shell or Documents folder.
waitsFor: QF-M (ReposSettings.tsx), NM-E, NM-I2, NM-G2, NM-D2 (ipc.ts, window.ts), QF-C1 and NM-D1, NM-S1 (ipc.ts) by file.

### PBS-T3b: Desktop shell tests B: permission helper, window policy, theme map, full screen, and the tests of PBS-13

Split from PBS-T3 (PLAN.md item B) and cut down in revision 1: it keeps the pure extractions and tests; the pickers and login-shell PATH import moved to PBS-13, and this package waits for it. Revision 2: row 34's locale hand-off is NOT in PBS-13; its tests (theme to `nativeTheme.themeSource`, locale and clock pass-through, "a locale follows the system language", "client-only mode starts no local server") are written here, pass on the parent, and a gap they show is built here and the main session re-runs waves.mjs (rule F8). Kind test, size M. Rows desktop-shell-33, 34, 40, 41, 43, 46: the DS-33, DS-34, DS-40, DS-41, DS-43 and DS-46 bullets of the PBS-T3a section below are the specification. Build here: the three extractions (window policy to a new windowPolicy.ts, fullscreen sync, the theme to `nativeTheme.themeSource` mapping) and the permission-helper geometry tests; plus any gap the PBS-13 tests show. Files: D/main/permHelper.ts, systemPrefs.ts, windowPolicy.ts (new), window.ts, ipc.ts, windowLifecycle.ts and their tests. The login-shell import merges PATH only, never other variables (PBS-13). waitsFor PBS-13, NM-E, NM-I2, NM-G2, NM-D2.

### PBS-T3a: Desktop shell tests A: menu, divider, mouse navigation, tabs command, folder drop (test, M)

REVISION 2 NOTE: only rows 03, 14, 23, 30 and 31 are this package's (plan.json). The row list and the shellEnv.ts, paths.ts, server.ts and systemPrefs.ts files named below belong to PBS-13 (pickers, PATH import) and PBS-T3b (rows 33, 34, 40, 41, 43, 46 tests).

PLAN.md split (item B): this section keeps the bullets DS-03, DS-14, DS-23, DS-30 and DS-31 (rows desktop-shell-03, 14, 23, 30, 31; files appMenu.ts, window.ts, ipc.ts, windowLifecycle*, Stage.tsx, sidebarFolderDrop.ts, fileDragOut.ts, preload, daemon tabs serve.ts). The bullets DS-33, DS-34, DS-40, DS-41, DS-43, DS-46 are PBS-T3b.

Rows: desktop-shell-03, desktop-shell-14, desktop-shell-23, desktop-shell-30, desktop-shell-31, desktop-shell-33, desktop-shell-34, desktop-shell-40, desktop-shell-41, desktop-shell-43, desktop-shell-46.

- DS-03: appMenu.test.ts for Check for Updates (app and Help menus, appMenu.ts:110,189), Paste and Match Style (:133), the title, Help role.
- DS-14: extract the divider math (Stage.tsx:57,220,442: 360 minimum, keyboard step, persistence) to a pure module; tests plus an e2e drag and key step. The cited splitter.test.ts tests a component nothing renders.
- DS-23: extract the swipe and app-command mapping (window.ts:131-134) to windowLifecycleLogic.ts and test it. Build: macOS mouse back and forward buttons (button 3 and 4) in the renderer, because Electron's app-command is not sent on macOS.
- DS-30: tests for `openFolder`, the session link and the `tabs .` path in packages/daemon/src/tabs/tabs.test.ts with a fake server.
- DS-31: tests for the sidebar folder drop (lib/sidebarFolderDrop.ts, Sidebar.tsx:511) and `desktop:startFileDrag` (ipc.ts:300-305: path validation, 50-file cap).
- DS-33: tests, and build the gaps: the folder picker gets a default path (last used), a native image picker for a project icon and a multi-file JSON picker for VS Code themes (start in ~/.vscode/extensions, 256 KB per file). The picker returns data only, never a path to read later.
- DS-34: tests for theme to `nativeTheme.themeSource` (extract the mapping) and for locale and clock pass-through (timeFormat withClock). (Revision 2: the locale hand-off already works at bf76608f6, see PBS-13; write the tests and build only a gap a test shows, in PBS-T3b.)
- DS-40: geometry tests for the permission helper (permHelper.ts:26-45: follow, drag bounds, close when granted).
- DS-41: extract the main-window policy (window.ts:61-80: will-navigate, will-frame-navigate, window-open deny) to a pure module and test file://, off-origin, javascript:, canvas and srcdoc frames.
- DS-43: build the login-shell PATH import for the packaged server and daemon (read once, timeout, merge PATH only, never other variables), plus a test; test the client-only mode (`desktop:setRemoteOnly`) starts no local server.
- DS-46: extract the fullscreen sync (window.ts:127-131) and test enter, leave and resend after reload; native window full screen driven in an e2e (fix-fullscreen-back-arrow.spec.ts tests the Stage layout, not the window).

Files: D/main/appMenu.ts, D/test/appMenu.test.ts, D/main/window.ts, D/main/ipc.ts, D/main/windowLifecycle.ts, windowLifecycleLogic.ts and its test, D/main/permHelper.ts, D/main/paths.ts, D/main/server.ts, D/main/systemPrefs.ts, R/components/Stage.tsx, R/lib/sidebarFolderDrop.ts, R/lib/fileDragOut.ts, D/preload/index.ts, packages/daemon/src/tabs/serve.ts and tabs.test.ts, new D/main/windowPolicy.ts, D/main/shellEnv.ts and their tests.

Blocking review items: window policy loosened while extracting; a picker returning file contents the renderer could not otherwise read; the login-shell import copying secrets from rc files; tests that depend on the owner's real shell or Documents folder.

waitsFor: GP-1, GP-5, KB-1 (appMenu.ts, appMenu.test.ts), NM-D1, NM-S1 (window.ts, ipc.ts, windowLifecycle*, permHelper.ts, systemPrefs.ts, Stage.tsx), QF-C1 (window.ts, ipc.ts), QF-F1 (server.ts), QF-H (ipc.ts), NM-E, NM-I2, NM-G2, NM-D2 (ipc.ts, Stage.tsx, window.ts).

---

## Not applicable

- browser-preview-01: the T3 chord Mod+Shift+J for "preview toggle". Chrome's Cmd+Shift+J is Downloads (History menu in D/main/appMenu.ts, webGuard.test.ts) and DECISIONS says Chrome wins. The panel toggle exists as Mod+I and View > Show Stage.
- browser-preview-26: passkeys that create or use a credential. DECISIONS reason 3: it needs an Apple provisioning profile and signing entitlements that do not exist here, and Electron 45 has no platform-authenticator API. The probe (web:passkeyStatus, BrowserSettings.tsx:269) and its "unverified" label stay.
- desktop-shell-46: a page fullscreen kept inside its panel. Chrome's page fullscreen fills the window and DECISIONS makes Chrome's behaviour win; sitePerms.ts:38 already refuses it to Bot pages.
- desktop-shell-11: the Android device tab. DECISIONS item 8 puts Android out of scope; the iOS Simulator device surface exists.
- terminal-desktop:fa1236bb44: the sliver filter applies to a tree with element bounds; the Tabs snap helper (native/snap/main.swift) returns window bounds and text only, so there is nothing to filter. Revisit only if SnapShot starts returning element bounds.

## Already fixed or owned elsewhere

- browser-preview-31 and desktop-shell-42: the headline test is bg-dl.names:8; the stale Ctrl+Mod replay is corrected in D/main/webGuard.test.ts:111 (BH-3, merged). BG-DL owns any residual red.
- browser-preview-26 Basic Auth: D/main/pageDialogs.ts:121 (`app.on('login')`).
- browser-preview-20 setting and wiring: S/plugins/boathouse-browser/index.ts:47, S/plugins/claude-code/browsershim.ts:12-26, daemon/src/browsershim.ts.
- browser-preview-04 Most visited, Favorites, Library, Local servers with Stop: R/components/NewTabPage.tsx:85,192, R/lib/openBox.ts:237-250.
- browser-preview-22 Duplicate, Close, Close others, Close to the right, reopen, agent-tab confirm: R/components/BrowserStrip.tsx:273-279,445-461.
- browser-preview-21 HTML half: D/main/htmlPages.ts, D/main/htmlScope.ts, htmlScope.test.ts.
- browser-preview-24 popups and tabs: D/main/popups.ts, webGuard.test.ts:197.
- desktop-shell-22 F6 and Shift+F6 area cycle, F2 rename, Shift+F10: R/lib/keyRules.ts:20,31,38.
- browser-preview-37 selector, html, 16 styles, nearest component and line: D/shared/pickElement.ts:15-18.

## Owner QA at the end (NEEDS_REAL_ACCOUNT)

browser-preview-18 and desktop-shell-29 (default web browser; packaged build), browser-preview-50 (streamed browser tabs on a paired iPhone), browser-preview-51 (remote localhost tunnel) and browser-preview-52 (port forwarding) (two linked computers), desktop-shell-36 and desktop-shell-37 (SnapShots window capture and app text; Screen Recording and Accessibility grants), desktop-shell-48 (update check against a real release feed), desktop-shell-49 (Apple on-device speech; macOS 26 with Apple Intelligence), desktop-shell-52 (SSH hosts and connectivity prompts; a real SSH host).
