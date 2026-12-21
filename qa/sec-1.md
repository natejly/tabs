# sec-1: Browser relay and owner-tab takeover (read-only review at c097eee6)

Scope: PRs #1528, #1553, #1591, #1647, #1558, #1600, #1657, #1667, #1680, audit finding content-01, and the AgentPreviews port-less proxy-bypass key. Code read only, in the qa-read snapshot. Nothing was run.

Checked and found sound: the relay socket is owner-only (relay.ts:201-214, bearer subprotocol, origin check, halted check); the whole `/api/boathouse-browser/*` prefix is `ownerOnly` except the phone watch routes, which sit behind `phoneWatch`/`phoneControl` (default off); take_owner_tab always asks (tool.ts:138, `_sensitive: 'takeover'`); banks are refused on both ends; `DOM.setFileInputFiles`, cookies and storage are not in OWNER_TAB_METHODS; Bot sessions get botRequestBlocked on every request; download notes are flattened to filename characters; the Bot import has no Bot tool; Firefox profile paths come from profiles.ini with `..` and absolute paths refused.

## Findings

| id | sev | area | title | where |
|---|---|---|---|---|
| sec-1-01 | high | content-01 | Library HTML page reads sibling Library files and has the internet (confirmed) | htmlPages.ts:58-62, 77-99, 130-137 |
| sec-1-02 | medium | #1680 | Any `.html` opened by Finder or another app becomes a page with its whole folder readable and the internet, no prompt | index.ts:246, links.ts:43, htmlPages.ts:65-76 |
| sec-1-03 | medium | #1528/takeover | take_owner_tab approval is not bound to the site it named; a tab can move during the wait | tool.ts:129-138, 424-426; botRelayShim.ts:243-262 |
| sec-1-04 | medium | #1558/#1600 | prompt() and sign-in sheets embed page text in an inline script with JSON.stringify: `</script>` breaks out and can fake the heading | pageDialogs.ts:115, 131-132 |
| sec-1-05 | medium | #1680 | App-scheme prompt has no gesture check on navigation and redirects; "Always allow" then opens vscode:, cursor:, obsidian: silently | web.ts:102,118; external.ts:16-20; pageDialogs.ts:45 |
| sec-1-06 | medium | rebinding | Bot tabs and file pages check DNS once, Chromium resolves again (rebinding to 127.0.0.1 or LAN) | netGuard.ts:75-87; web.ts:74-76; htmlPages.ts:136 |
| sec-1-07 | low | AgentPreviews | Port-less key for http default port widens the proxy bypass to every port of that host | botRelay.ts (protocol):99; previewGuard.ts:65, 104 |
| sec-1-08 | low | #1558 | Owner-session guard for the server's port misses several loopback spellings | previewGuard.ts:40-46; web.ts:73 |
| sec-1-09 | low | #1657 | Phone file-chooser upload has no real size cap (chunked body) | phonepeek.ts:53-54; http.ts:149 |
| sec-1-10 | low | #1553 | Bot download of unknown size has no cap after the owner says yes | botDownloads.ts:35-36, 49 |
| sec-1-11 | low | #1600 | Share-your-screen dialog does not name the site and does not check the tab is the one showing | sitePermsMain.ts:136-145 |

## Details

### sec-1-01 (high) content-01 confirmed
htmlPages.ts serves a Library page and, through `serveLib` (77-99), any other Library file of the same Bot and the same `ownerKind` by path (list at 86, read at 88). `headers()` (59-62) sets no Content-Security-Policy, and the request filter (130-137) allows every public http(s) and ws(s) origin. A Bot-written HTML file therefore runs `fetch('tabspage://<token>/notes.md')` and posts it to any public host, or uses an `<img>` URL. A Bot that read a hostile web page can plant such a file; the owner only has to open it. Filenames must be guessed, but Library names are predictable (the page itself usually names its siblings). Fix: serve Library and folder pages with `Content-Security-Policy: default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; form-action 'self'; frame-src 'self'`, and put internet access behind an explicit per-page toggle. Alternatively drop sibling reads when the page is allowed the internet.

### sec-1-02 (medium) HTML opened from outside the app gets folder plus internet
#1680 registers Tabs for `.html`. `open-file` (index.ts:246) takes any absolute `.html` path from the OS and calls `navigate('htmlfile:...')`, which opens it at once as a `path` page (context.tsx runOsTarget). `scopeOf` (htmlScope.ts:10-17) only refuses the home folder itself and the deny list, so `~/Downloads/invoice.html` makes all of `~/Downloads` readable by the page (serveDir, 65-76), and the page has the internet (same filter as sec-1-01). Scenario: the owner double-clicks an HTML attachment saved in Downloads; its script reads `statement.pdf`, `passport.jpg` and other guessable names in that folder and uploads them. Fix: for OS-handed files serve only the entry file (and subfolders under a folder named after it), or ask once with the folder named; plus the CSP from sec-1-01.

### sec-1-03 (medium) takeover approval not bound to the approved tab state
`prepareOwnerTab` reads the tab's site at prepare time (tool.ts:132-138) and the card says "Take over your <site> tab?". On approval, `run` calls `Boathouse.takeTab` with only `{ ownerTab }` (tool.ts:426). `BotShim.takeTab` (243-262) re-checks only the sensitive-site list, not that the site is the one approved. Approvals can wait hours. Scenario: card for a docs tab is approved after the owner has since signed in to their mail or an admin console in that same tab; the Bot gets that tab. Compare `upload`, which re-checks the site after the wait (tool.ts:569-570). Fix: pass `site: _site` in the takeTab params and make `takeTab` throw when `lockOf(url) !== site`.

### sec-1-04 (medium) inline-script injection in the dialog sheets
`sheet()` builds `<script>` text with `JSON.stringify(heading)`, `JSON.stringify(text)` (the page's prompt message, up to 1000 chars) and `authTitle(a)` (the server's realm) (pageDialogs.ts:115, 131-132). JSON.stringify does not escape `<`, so a message or realm containing `</script><script>...` runs script in the sheet (CSP allows inline scripts). The injected script cannot reach the network, but it controls what the owner reads: a page can show a prompt headed "accounts.google.com says", or a Basic-auth sheet that claims another host, and the typed password goes to the real requester (the attacker). Fix: escape `<` as `<` (and U+2028/9) in every value embedded in the script, or pass values through a `data-` attribute and `textContent`.

### sec-1-05 (medium) app-scheme launch path skips the gesture rule
The header comment of confirmExternal says a page with no gesture never reaches it, but `nav` in web.ts:102 (will-navigate) and the will-redirect hook (web.ts:118) call it with no `gestureActive` check; only window.open does (popups.ts:139). A page can `location = 'zoommtg://...'` on load, or a server can 302 to it, to raise the modal repeatedly. Worse, once the owner ticked "Always allow <site> ..." (pageDialogs.ts:45), the same navigation opens the OS handler with no prompt at all. The list (external.ts:16-20) includes command-capable handlers: `vscode:` (clone, extension install), `cursor:` (MCP install deep link), `obsidian:` (note creation, plugin URIs). Those apps ask again, so this is a launch-and-prefill primitive, not code execution. Fix: require the gesture in `nav`/redirect for external schemes (the popups.ts gesture map), never remember `vscode`, `cursor`, `obsidian`, and rate-limit prompts per tab.

### sec-1-06 (medium, unsure of reach) DNS rebinding on Bot tabs and file pages
netGuard.ts:75 says it plainly: the name is resolved in main and again by Chromium. A Bot tab (and a Library or folder page, htmlPages.ts:136) that loads `https://evil.example:PORT/` can have the attacker DNS answer a public address to `lookupAll` and 127.0.0.1 or a LAN address to Chromium. The page is then same-origin with a local service and can read it: Ollama, dev servers without a Host check, router pages. The Tabs server itself is protected by browserGuard's Host check (auth.ts:20-24). Path: prompt injection sends a Bot to the attacker site, which is the normal Bot browsing case. Fix: send Bot and file-page sessions through a small local filtering proxy (as previews already use `setProxy`) that resolves, checks and connects to the same address; or add `--host-resolver-rules` pinning is not workable, so the proxy is the clean option.

### sec-1-07 (low) port-less key widens the proxy bypass
`hostPortKey` (protocol botRelay.ts:99) leaves the port off for http and ws on the default port, so approving `http://localhost/` gives key `localhost`. `proxyConfig` (previewGuard.ts:65) emits it unchanged in `proxyBypassRules` after `<-loopback>`. A Chromium bypass rule without a port matches every port, so the Bot's preview partition regains direct loopback for all ports on that host, for traffic that does not pass webRequest (WebRTC, WebTransport, preconnect). fetch, XHR and sockets are still filtered by `allows()` (key-exact). Needs the owner to approve a port-80 preview, so rare. Fix: in `proxyConfig`, map a key with no `:port` to `${key}:80` before it goes into the bypass list (leave the stored key and `allows()` as they are).

### sec-1-08 (low) loopback spellings missed on owner sessions
`isAppLoopbackPort` (previewGuard.ts:40-46) matches only localhost, *.localhost, 127.x.x.x, 0.0.0.0 and `[::1]`. Not matched: `localhost.` (trailing dot), `[::ffff:7f00:1]`, `[::]`, and names that resolve to loopback (`localtest.me`). Owner sessions use only this check (web.ts:73); Bot sessions are covered by botRequestBlocked, which strips the dot and blocks mapped and unspecified addresses. The server still demands the bearer token and a loopback Host, so the reach is its unauthenticated routes. Fix: reuse `botRequestBlocked`'s host normalisation (strip the trailing dot, call `isBlockedIp` on literals) in `isAppLoopbackPort`.

### sec-1-09 (low) phone chooser upload unbounded
`POST /api/boathouse-browser/:id/chooser` only compares the Content-Length header with 100 MB (phonepeek.ts:53), then `await c.req.arrayBuffer()` (54). The JSON body limit does not apply (http.ts:149, "uploads stream with no cap on purpose"). A chunked body has no header and is read whole into memory. Reachable only by the owner or a paired iPhone with both phone switches on and a held browser. Fix: count bytes while reading and abort past CHOOSER_MAX_BYTES.

### sec-1-10 (low) download of unknown size
`botDownloadRefusal(total)` cannot refuse when the size is 0 (shared/botDownloads.ts:12; botDownloads.ts:35-36). After the owner's yes (`item.resume()`, 49) nothing stops a stream. Fix: on `updated`, cancel when `getReceivedBytes()` passes MAX_BOT_DOWNLOAD_BYTES.

### sec-1-11 (low) screen share dialog
`displayMediaRequest` (sitePermsMain.ts:136-145) shows "A page wants to share your screen" without the site and with no check that the requesting tab is the one on screen (the permission path has `whileOpen` and a same-origin check; this does not). Blink needs a user activation, so this is a spoofing and background-tab concern only. Fix: put the top origin in the message and refuse when the requesting guest is hidden.

## Not findings, noted
- `ownerTabDenied` STORAGE_JS regex (botRelayShim protocol) is bypassable by string concatenation, but a Bot cannot supply `Runtime.evaluate` text on an owner tab (evaluate is preview-only); no path to harm today. If a future action passes model text to Runtime.evaluate on an owner tab, the regex is not a boundary.
- History navigation (`Page.navigateToHistoryEntry`) on a handed tab is not covered by `navAllowed`; the next command revokes on a sensitive site (grantOk), so the cost is one GET with the owner's cookies. Low, left out.
- `certProceed` trusts a host for all ports until quit; the owner chose it. Acceptable.
