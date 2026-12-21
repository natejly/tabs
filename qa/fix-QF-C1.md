# QF-C1: Library and HTML content trust (branch fix/qa-qf-c1)

Fixes for content-01, sec-1-02, sec-1-04, content-02, content-03, content-04, content-05, content-07, content-10 and sec-3-08. Each was read in the code, tested, then fixed where every caller routes through.

## Findings

### content-01 / sec-1-01 (high): a Library HTML page had the internet and read sibling files
- Wrong: `main/htmlPages.ts` served Library pages (and their sibling Library files, same origin) with no Content-Security-Policy, and the session filter let every public http(s)/ws(s) request through. A Bot-written page could `fetch('/notes.md')` and post it anywhere.
- Fix: every document response (html, svg, xml) from the `tabspage` scheme now carries `pageCsp(false)` (shared/htmlPage.ts): `default-src 'none'`; script/style inline allowed; connect, img, media, font, frame, worker and child sources only `'self'`, `data:`, `blob:`; `form-action 'none'`; `base-uri 'none'`; `object-src 'none'`. The request filter cancels anything but `tabspage:`, `data:` and `blob:` for a page the owner has not allowed (decided per request from the requesting guest's registration, unknown means no). A link or window out of a file page now needs a real click or key (the gesture preload is registered on the page session; `takeGesture` in popups.ts, used by web.ts navigation and window.open), so a script cannot open a tab whose URL carries data.
- Owner switch: "Allow internet for this page" in the file-page toolbar, off by default, remembered by SHA-256 of the page's bytes (`html-net-allow.json` in userData, newest 500). On, the page gets its own token (own origin) that serves only the entry file, never a sibling, and the CSP/network block is lifted for public http(s)/ws(s) (never the app server, loopback, LAN, file:). If the bytes no longer match an allowed hash (a Bot edits it) the page is served with the block again and the switch reads off. Bytes are hashed as served, so a swap between check and serve cannot keep the grant.
- Proof: a live Electron probe (audit-1219/qa/qf-c1-probe/main.js, own port, temp user data, no window shown) loads a page that first fetches its sibling `/secret.txt`, then tries to send it out by fetch (cors and no-cors), XHR, sendBeacon, Image, WebSocket, EventSource, Worker, importScripts, dynamic script and import(), `<base>` plus relative image, form submit, WebRTC STUN, preconnect, dns-prefetch, prefetch, preload, stylesheet, `@import`, CSS background, img, video, audio, iframe, object, embed, script, `<a ping>`, window.open and `location`. Without the policy: 23 requests reached the attacker server (22 GETs and the beacon POST), the form submit and `location` navigated away, and 10 TCP connections opened. With `pageCsp(false)`: 0 connections and 0 requests; only `location` and `window.open` reached the app's handlers, which (above) need a gesture. Unit tests: test/htmlCsp.test.ts pins every directive (no http:, https:, ws:, `*` or host in any fetch directive, `form-action 'none'`, `base-uri 'none'`), the hash list helpers and the net variant.

### sec-1-02 (medium): Finder-opened HTML got its folder plus the internet with no prompt
- Same registration path (`register` for `kind: 'path'`), so the same policy applies: the folder is still readable by the page, but nothing can leave it, and the internet is the owner's per-page switch. Path and symlink escapes were already covered by htmlScope.test.ts; the net page serves only the realpath of the entry (`real !== reg.entry` is a 404).

### sec-1-04 (low): `</script>` in sheet text broke out of the inline script
- Fix: one helper, `jsonForScript` (protocol/src/scriptjson.ts), escapes `<`, `>`, `&`, U+2028 and U+2029. Used by the sign-in and prompt sheets (pageDialogs.ts) and by every other JSON embedded in a script: canvas tsxShell, the sandbox renderer page, the canvas PDF export page.
- Test: protocol/src/scriptjson.test.ts (closing tags, comments, separators, round trip, evaluated as a script literal). The pdf.test.ts expectation changed on purpose (`>` is now escaped too).

### content-02 (medium): PDF and image viewers never reloaded on rewrite
- Fix: `loadBlob` in FileViewer depends on the file's change stamp (`fileStamp(version, updatedAt)`), so a rewrite fetches new bytes. Test: viewerHeader.test.ts pins the stamp. The reload itself is a QA item (below).

### content-03 (medium): html fences could not run scripts
- Decision: an intended feature. The `html preview` fence is a documented opt-in (MdEmbed `HtmlPreview`: "the block's own html in a sandboxed frame"; HEIGHT_SCRIPT auto-height; will-frame-navigate allows its frames), and T3's inline HTML renders run sandboxed (audit-1219/t3 browser-preview-53). A srcdoc frame inherits the app's `script-src 'self'`, so no inline script ever ran.
- Fix: the block's html is handed to main (`desktop:canvasSnippet`, in the pop-out channel set), kept by hash (2 MB cap, newest 100), and the frame loads `canvas://s/<hash>/1` from the canvas scheme with its own policy (`SNIPPET_CSP`: inline scripts and styles only, no network of any kind, no frames, no forms) in a sandbox without `allow-same-origin`. If it cannot register (no desktop shell, over 2 MB) it falls back to the old script-free srcdoc. Unlike Bot canvases, the snippet policy has no CDN hosts. Exports (static frames opened in a browser) are unchanged.
- Tests: htmlCsp.test.ts (policy, hash address, cap, strict address parse, eviction).

### content-04 (low): UI_GUIDE left ui_render unloaded
- Fix: the guide now says `tool_search "ui_render ui_edit ui_components"` (exact names load all three; 643 of 650 characters). Test in genui.test.ts runs the quoted query through `searchDef` and checks all three load; golden snapshot text updated for the guide sentence only (the golden test was already failing on origin/build for unrelated tool drift).

### content-05 (low): HTML thumbnails went to Quick Look
- Fix: html/htm removed from the Quick Look set; `renderThumb` draws an HTML file, attachment or doc through the offline sandboxed renderer (strict CSP in front, no network) or returns nothing (file icon). The old canvas fallback that drew the markup as text, and then Quick Look, is gone. Test: a fake `qlmanage` on PATH records calls; none happen with or without a renderer; oversize returns the icon.

### content-07 (low): cleanCss bypassed by CSS escapes
- Fix: `cleanCss` also reads the sheet as the browser does (comments dropped, escapes decoded, repeated until nothing is left); if that reading holds anything to strip it returns the stripped reading (no backslash or comment left to read again), or empty if it cannot be flattened in four rounds. A sheet whose escapes are only class names is untouched. Test: 17 alternate spellings (`\75rl(`, `u\72l(`, uppercase, 6-digit, `@\69mport`, `image\2d set(`, `\65xpression(`, `-moz-\62inding`, double escapes, comments inside tokens).

### content-10 (low): a failed thumbnail stuck until restart
- Fix: misses expire after 60 s (`MISS_MS`), keys already carry the file version so an edit retries at once. Test uses an injected clock.

### sec-3-08 (low, plausible): stored view HTML unbounded
- Reproduced: `viewOf` accepted 5 MB per stored view (30 per server, 20 per session, all read back on each list). Fix: cap lowered to 2 MB and an oversize view now throws "The app view is larger than 2 MB, so it is not shown" (callers log it; the Bot still gets the text result). Test updated in mcp-apps.test.ts (cap, UTF-8 bytes, base64 blob, oversize blob).

## Left out
- None. Notes: a PDF opened as a file page gets no switch (no HTML); a net page's relative assets do not load by decision (isolated origin, entry file only).

## What the QA round should check
- Real Electron, own port and temp data: open a Library `.html` that reads a sibling and tries to send it out (the probe's page works as a fixture): nothing leaves; the toolbar shows "Allow internet for this page" off; turning it on reloads the page on its own origin, sibling fetches 404, public requests work, loopback and LAN stay blocked; editing the file turns it back off; relaunch keeps the answer for an unchanged file.
- Double-click an `.html` from Finder: same behaviour.
- Click a link and use `target=_blank` on a file page (opens a Browser tab); a script-only `location=` or `window.open` does nothing.
- An `html preview` fence in chat and in a document: inline scripts run, height follows content, `fetch` and images from the web do not.
- Rewrite a Library PDF and an image: the open viewer reloads.
- Sign-in sheet and prompt() with `</script>` in the message or realm: shown as text.
- A Bot with a non-native-search provider: first `ui_render` loads on the first search.
- Library grid with an HTML file: icon or offline thumbnail; Quick Look never runs.
- An MCP view over 2 MB: the call returns its text, a warning is logged.
- Not verified here: the gesture preload on a real webview guest (the preload registration and click-gated navigation are code only), the toolbar switch layout, and the sheet itself (helper tested, not the window).

## Adversarial review round (blocking issues fixed)

- content-01 / sec-1-02 (gesture gate not tied to the link): a click anywhere let a script open a tab with data in the URL. Now a file page's link or window.open needs a trusted gesture AND the owner confirms an "Open link?" dialog showing the whole address (`confirmFileLink` in main/pageDialogs.ts, text from `fileLinkPrompt` in shared/htmlPage.ts; addresses over 2000 characters are refused, one dialog at a time). Used by web.ts will-navigate and popups.ts setWindowOpenHandler. The ask-before-open path the decision called for.
- content-01 test: the escape decisions are now pure functions in shared/htmlPage.ts that main calls: `pageRequestVerdict` (session filter: default deny, only tabspage of a known token, data:, blob:; the web only for an owner-allowed page, then the private-address lookup), `mayServe` (internet page serves its entry only, 404 for siblings), `stillNet` (bytes changed drops the grant). test/htmlCsp.test.ts pins each; removing the filter or the entry-only rule fails them.

## Minor notes
- Quick Look test "pdf and docx first page via Quick Look" fails the same on origin/build (checked with the old thumb.ts and test): not this PR.
- Cached Quick Look PNGs for HTML: HTML files now use cache key prefix `file4-` (`fileThumbKey`), so the old `file3-` PNGs are never served. Test in thumb.test.ts.
- Views stored over 2 MB: `checkViewSize` refuses them (413) when opened, in both app view routes. Test in mcp-apps.test.ts.
- Net-allowed pages share one partition: its storage and cookies are cleared when the last file page closes.
- Snippet map: capped at 20 MB in total as well as 100 entries (newest kept). Test in htmlCsp.test.ts.
- cleanCss: now also strips src(), paint(), element(), cross-fade() and the -webkit forms. Test in officeSandbox.test.ts.
- Typecheck: server clean; desktop has two duplicate-identifier errors in renderer/plugins/claude-code/sessions/actions.ts, not touched here.

QA-prep fix package; adversarial review before merge, full QA round before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Adversarial review round 2
- WebRTC bypass (content-01 / sec-1-02): a file page's RTCPeerConnection with a stun:/turn: server sent UDP past the CSP and webRequest. Now `pageWebRtcPolicy(net)` (shared/htmlPage.ts): file guests start on `disable_non_proxied_udp` (web.ts) and htmlPages.ts re-applies it on every did-navigate from the registration's net switch (`default_public_interface_only` only when the owner gave the internet). New e2e in e2e/pr/feat-html-files-as-pages.spec.ts binds a UDP listener and asserts 0 datagrams: passes with the fix on 4 projects, fails (datagrams received) with the two policy lines reverted.
- Wiring test (test/htmlCsp.test.ts): source check that htmlPages.ts calls pageRequestVerdict, mayServe, stillNet, pageWebRtcPolicy and that web.ts/pageDialogs.ts use the policy and cooldown.
- confirmFileLink: after Cancel, that page (guest id) is silent for 30 s (`linkCooledDown`, unit tested).
- Link cap lowered from 2000 to 500 characters so the whole address fits a small dialog.
- Typecheck: only the two pre-existing actions.ts duplicate-identifier errors.

## Round 3 (re-review holes)
- Spec left red (content-01 / sec-1-02): e2e/pr/feat-html-files-as-pages.spec.ts now asserts the served CSP equals `pageCsp(false)`, that a network-off page cannot fetch a public address (stub proxy sees nothing) but can read its sibling, that the toolbar switch lifts the block (own origin, public reachable, siblings 404, loopback/app/LAN/file still blocked), and that an edited page loses the grant again. Green on large-dark in isolation (both tests).
- Policy applied after commit: new `GuestNet` (shared/htmlPage.ts), fail closed. The guest is shut (webRequest allow = no, WebRTC = no UDP) on did-start-navigation / will-navigate / will-redirect, before the new page commits; it opens only at did-navigate when the committed page's registration has the switch on. Unknown guest = shut; the request filter needs both the guest state and the registration. Unit-tested (swap, unknown, drop) plus wiring test.
- pageDialogs `cancelled` map: pruned on the guest's `destroyed`, and not written after a guest is already gone.
- Merged origin/build (conflicts in index.ts, pageDialogs.ts, web.ts, WebToolbar.tsx, protocol docs.ts): i18n `t()` kept, snippet imports kept, UI_GUIDE takes upstream's wording (same fix), my genui test adapted, golden taken from origin/build (the golden test fails on origin/build too).
- Checks: htmlCsp/htmlScope/officeSandbox 34 pass, scriptjson, docs, genui pass; typecheck protocol, desktop, server clean.

## Round 5 (review 4)
- Start: finished the interrupted `git merge origin/build` (the three hand resolutions in pageDialogs.ts, popups.ts and web.ts were checked against both sides: every build change, including private sessions and QF-C2 external-link work, and every branch change kept) and committed it (0e8ac32a6). Branch was 9 commits behind build at the start; those merged by that commit are the ones the interrupted merge had staged.
- Blocker 1 (cancelled map pruning): `noteCancelled(wc)` (pageDialogs.ts) is the only writer of `cancelled` and hooks `wc.once('destroyed')`; confirmFileLink only calls it. Wiring test in htmlCsp.test.ts: confirmFileLink holds no `cancelled.set(`, noteCancelled has the destroyed hook and the set.
- Blocker 2 (prevented navigation shut a net-on page): htmlPages.ts no longer shuts on will-navigate or will-redirect (web.ts prevents those, nothing would reopen). It shuts on did-start-navigation only, and on did-stop-loading `GuestNet.settle(id, net, loading)` (shared/htmlPage.ts) gives the page on screen its own answer back when a navigation never committed (204, failed load, download), and re-applies the WebRTC policy. Tests: `GuestNet: a prevented navigation leaves a net-on page with its network...` (prevented link, stopped without committing, net-on swapped for net-off stays shut, unknown guest stays shut) and the wiring test that will-navigate/will-redirect no longer call shut and did-stop-loading calls settle. e2e: after the switch is on, a script `location=` (prevented, no click) leaves `fetch` to the public stub working.
- Minor, net-on to net-off swap: covered by the GuestNet unit test (start then commit false stays shut through settle).
- Minor, e2e flake: wait for the guest's first load to finish before clicking the switch (the switch re-navigates; the abort was the -3 ERR_ABORTED console error), and the library upload visibility timeout is 30 s instead of 7 s.
- Proof: with htmlPages.ts, shared/htmlPage.ts and pageDialogs.ts at the previous commit, htmlCsp.test.ts fails tests 17 and 18 (16 pass); restored, 18 pass.
- Decision: no sandbox change beyond this; the brief gap between a prevented click and nothing is none, because a prevented navigation never changes state.

## Round 6 (review 5)
- Blocker 1 (import cycle, privatePopupAllow.test.ts failing): popups.ts no longer imports pageDialogs. `installPopupHandling` takes an optional `confirmLink` option and web.ts passes `confirmLink: confirmFileLink`; with no callback a file page's link opens nothing (fail closed). Files: packages/desktop/src/main/popups.ts, main/web.ts, test/htmlCsp.test.ts.
- Test: new wiring test in htmlCsp.test.ts (popups.ts has no pageDialogs import or confirmFileLink, calls `o.confirmLink(`, web.ts injects it). Proof: with popups.ts and web.ts at 4d2b4e6c1, htmlCsp + privatePopupAllow give 18 pass, 3 fail (the new wiring test and both privatePopupAllow tests, "does not provide an export named 'session'"). On the fix: 21 pass, 0 fail.
- Blocker 2 (verification): desktop `pnpm typecheck` finished clean (exit 0, tsconfig.node and tsconfig.web). e2e: NOT run to completion. The electron-vite build finished (exit 0), but the playwright run (`e2e/pr/feat-html-files-as-pages.spec.ts`, large-dark, HEAVY_SLOTS=2) waited more than an hour in heavy.sh (load average 150+, cap reached) and never started. The change is main-process wiring only (a callback passed instead of an import); the e2e needs a rerun when load allows.
- Minor (33 other desktop test failures vs build): not compared; the machine load cap made a second full run impractical. The fix touches only popups.ts/web.ts wiring.

## Round 7 (review 6)
- Blocker 1 (stale base, conflict): merged origin/build (14 commits, QF-D1 included) as f69165c48. The only conflict was the import line in packages/server/src/mcp-apps.test.ts; kept both build's `domainOk` and the branch's `checkViewSize` (2 MB cap tests intact). Typecheck server, protocol, desktop (tsconfig.node and web): clean. mcp-apps.test.ts: 18 pass, 0 fail. htmlCsp + privatePopupAllow: 21 pass, 0 fail.
- Blocker 2 (e2e): `e2e/pr/feat-html-files-as-pages.spec.ts` run after the merge (electron-vite build, then playwright, HEAVY_SLOTS=2, fake provider, no focus): 8 passed, 0 failed across small/large light/dark (page styling/point-at/edit reload/scope, and the WebRTC UDP check).
- Minor: `pnpm test:scoped --no-e2e` has one failure, the Quick Look pdf/docx first page test (macOS only), which the spec records as failing identically on origin/build; other scoped tests pass (59+1+48 pass). Not re-proved against build this round.
- Decisions: none new.

## Round 8 (review 7)
- Blocker 1 (content-07, cleanCss bypassed by a quoted url() holding `)` or an escaped quote): `scrubUrls` in packages/desktop/src/renderer/src/plugins/office/officeSandbox.ts replaces the weak url() regex. It tokenizes the argument as CSS does (quoted string with backslash escapes, else unquoted up to the first `)`), keeps only data:image/, blob: and #fragment, and removes anything that does not parse cleanly (junk after the string, no closing paren) through the next `)` or the end. Used by scrubCss, so the escape-reading path (`u\72l(`) goes through it too.
- Test: officeSandbox.test.ts "quoted url() holding a paren or an escaped quote is tokenized, not skipped" (the four review strings plus spaced, junk-after-string and unterminated forms; plus a keep case for data:, spaced fragment, and blob: with a paren). Proof: with officeSandbox.ts at the parent commit the test fails (9 pass, 1 fail); with the fix 10 pass, 0 fail.
- Blocker 2 (server typecheck): `pnpm -C packages/server exec tsc --noEmit` via heavy.sh finished, exit 0. Desktop typecheck (node and web) also exit 0.
- Blocker 3: added test proved failing without its fix (above). The e2e spec was not touched this round (only a renderer-side CSS helper changed); see the PR body for its last run.
- Decisions: none new.

## Round 9 (INT-1223)
- Merged origin/build (51fe94142). Conflicts: main/ipc.ts POPOUT_CHANNELS (kept build's `desktop:downloadFile` and the branch's `desktop:canvasSnippet`), main/pageDialogs.ts import (build dropped `nativeTheme`; kept the branch's `jsonForScript`).
- G-05: components/addressbar.css `.wtb-net` uses `var(--t-12)` instead of `12px` (same size). G-16: components/WebToolbar.tsx wraps the internet switch in `<Tip label=...>` with the same text, no `title=`. Limits unchanged.
- Proof: on the merge commit 51fe94142 native-mac-guards.test.ts gives 25 pass, 2 fail (G-05, G-16); with the fix, native-mac-guards + htmlCsp + privatePopupAllow: 48 pass, 0 fail. Desktop typecheck clean. `pnpm test:scoped --no-e2e`: all pass.
- No screenshots: font size and text unchanged. Tip tooltip appearance (custom, not native) not checked live.
