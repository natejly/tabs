# Browser use by Bots and coding agents: audit (wt-graph @ fcaede318)

Static read only. No code run. Paths relative to the Tabs checkout.

## Findings (most severe first)

browser-agent-01 (high, bug) packages/server/src/plugins/boathouse-browser/tool.ts:441-443 and plugins/claude-code/browsermcp.ts:330
tab_new creates the tab (Target.createTarget) and then returns early when B.go reports an error or landing() blanks it, with no closeTarget and no "tabId tN" first line. The coding-session host registers a new tab only by parsing that first line, so the tab is never added to h.tabs. A navigate with no current tab becomes tab_new, so each retry leaks another tab. The cap check counts every non-owner tab of the Bot, so after 6 leaks every tab_new fails with "close one of yours" while none can be named. The browser is dead for that session until it ends.
Missed by tests: tabs.test.ts mocks createTarget and never fails the load.
Fix: close the new tab on the error and blank paths, or always return `tabId X` first. Make the coding host parse the id from any output.

browser-agent-02 (high, bug) packages/desktop/src/main/popups.ts:153 with botRelayShim.ts:311-320, 359
For a Bot session, any window.open or target=_blank started by a Bot click (a trusted gesture) becomes an OS popup window. It is never registered as a shim target. Target.getTargets lists only tabs made by Target.createTarget. "Sign in with Google/GitHub" popups and "open in new tab" links therefore appear on the owner's screen and cannot be seen, read, driven or closed by the Bot. The Bot clicks, gets "Done, page may have changed", and read_page shows the old page. The popup also stays open and navigable outside the allowlist and landing() checks.
Missed by tests: botRelayShim tests use fake tabs only, and no test covers a Bot click that opens a window.
Fix: route Bot popups and _blank links into createTarget-style Bot tabs, registered in shim.targets and subject to the landing/allowlist check. Or deny them and return "a popup was blocked, use navigate with this URL".

browser-agent-03 (high, missing_capability) packages/server/src/plugins/claude-code/browsermcp.ts:87
`if ((engineFor(s) && s.engine !== 'codex') || ...) return`. Only Claude Code and Codex sessions get the browser MCP host. Cursor and Grok coding sessions (and any other registered engine) get no browser, no preview and no evaluate. The owner goal, a Grok Bot orchestrating coding sessions that also browse, only works for two engines. Cursor query/args code has no MCP wiring and grok-cli/query.ts passes `mcp_servers: []`.
Missed by tests: no per-engine capability matrix test.
Fix: wire the host through each engine's CLI MCP config (Cursor `--approve-mcps`, Grok MCP config), or at least tell the model and the owner that the engine has no browser.

browser-agent-04 (high, missing_capability) packages/server/src/plugins/boathouse-browser/session.ts:253, 449
read_page uses Accessibility.getFullAXTree with no frameId and pages() keeps only `type === 'page'` targets. RELAY_METHODS (protocol/botRelay.ts) has no Target.setAutoAttach, Page.getFrameTree or frame-scoped evaluate. Iframe content is therefore invisible: embedded payment/auth forms, Stripe, captcha, Google Docs/Drive pickers, help widgets and most SaaS embeds. pageText (document.body.innerText) and the wall detector also stop at the top frame. Confidence medium: Chromium returns the root frame's tree by default, and I did not run it.
Fix: walk Page.getFrameTree, call getFullAXTree per frameId, and carry frameId in refs. Report "iframe present, content not readable" at minimum.

browser-agent-05 (high, missing_capability) packages/server/src/plugins/boathouse-browser/tool.ts:37, session.ts:305-309
click, hover and drag accept only an AX ref and use a single left click. There is no x/y pointer target, no right, middle or double click, and no modifier click. T3's PreviewAutomationClickInput has x/y, button and clickCount 1 to 3. Canvas apps (Figma, maps, Google Docs/Sheets, games), custom widgets with no AX role, text selection by double or triple click, and context menus are unreachable. The screenshot tool gives the model pixels it cannot act on.
Fix: add x/y (CSS px, validated against the viewport), button, clickCount and modifiers to click, hover and drag. Classify as click.

browser-agent-06 (medium, missing_capability) packages/server/src/plugins/boathouse-browser/session.ts:434-437
scroll does `window.scrollBy` only. Inner scroll containers (chat panes, modals, feeds, data grids, code editors) do not move. It returns "Scrolled." with no position or at-end signal. T3 scroll takes deltaX, deltaY and a locator. A model facing a modal list can only loop.
Fix: accept ref/x/y and dispatch mouseWheel at that point (the shim already marks mouseWheel). Return scrollY/scrollHeight.

browser-agent-07 (medium, reliability) packages/server/src/plugins/boathouse-browser/session.ts:441-447, tool.ts:273, 321, 478
go() polls document.readyState up to 100 times with no abort signal and no dialog check. When a page opens alert/confirm in onload, Runtime.evaluate blocks until the dialog closes. Each relay call times out at 30 s (relay.ts callMs) and evalIn's .catch turns that into '' and continues. The tool has noDeadline: true, so navigate can hang about 50 minutes and Stop does not interrupt it. Every other page call on a dialog-blocked tab (read_page, get_text, click) costs 30 s and returns the opaque "tab did not answer in time". Only status, dialog and wait_for check pageState. In the hidden/server browser, pageState never reports dialogs at all (session.ts:387-388, no Page.javascriptDialogOpening listener), so a frozen page shows "dialog: none".
Missed by tests: fixtures never open a dialog during load.
Fix: pass c.signal into go, and break out when pageState.dialog is set (report it). Check pageState before page calls in runAction. Listen for dialog events in the hidden browser.

browser-agent-08 (medium, security) packages/server/src/plugins/boathouse-browser/session.ts:297-309, tool.ts:87-95
The approval and sensitivity verdict (factsOf) is computed in prepare, before the card. run() dispatches at the element's quad centre with no hit-test. Two consequences. (a) A hostile page can overlay or swap the node: a transparent full-page overlay or iframe, a cookie bar over the target, or a "Cancel" button relabelled "Confirm payment" during the card wait. The approved description does not match what is clicked. (b) The snapshot epoch changes only on owner input, so a page-driven DOM change does not stale the ref.
Fix: before mousePressed, resolve DOM.getNodeForLocation(x, y) (or elementFromPoint) and require the hit node to be the target or its descendant. Recompute factsOf at run time and refuse if the classification or text changed since prepare.

browser-agent-09 (medium, security) packages/server/src/plugins/boathouse-browser/policy.ts:50-56, plugins/computer/password.ts:12-14
On an owner-allowed site, auto-run clicks are judged by words only: login, payment and SEND_VERBS. Destructive or consent actions are not floors: delete, remove, archive, cancel subscription, unsubscribe, deactivate, revoke, empty trash, Authorize/Allow (OAuth consent), Accept invite. Unnamed icon-only send buttons (aria-label empty) are not judged either. The computer-use classifier is stricter: `!f.named` means send, and an iframe means send. This browser's FACTS has no iframe, no named, no pointer or composer-near logic. On Gmail, Slack or GitHub (the sites an owner allowlists) an injected page or message can drive "Delete repository" or an icon send without a card. The ponytail comment accepts heuristics, but not these gaps.
Fix: reuse computer's kindOf with the same facts. Add destructive and consent verbs. Treat an unnamed button in a form or near a composer as send.

browser-agent-10 (medium, bug) packages/server/src/plugins/boathouse-browser/tool.ts:174-178, 568
landing() "blanks" a tab that moved to an untrusted site by calling B.go(about:blank). On a tab handed over by the owner (grant on a trusted site) a click that navigates to an unlisted site (SSO, a CDN, a partner domain) wipes the owner's own signed-in page and any typed form data. Only back-navigation could recover it. The owner decision allows cross-site navigation in handed tabs (bot-tabs-handoff.md:40), so blanking contradicts it.
Fix: on an owner tab, do not blank. Navigate back (Page.navigateToHistoryEntry) or just stop and tell the Bot, and let the owner decide.

browser-agent-11 (medium, missing_capability) packages/server/src/plugins/boathouse-browser/tool.ts:28 (ACTIONS)
There is no back, forward or reload action, although RELAY_METHODS carries Page.reload and navigateToHistoryEntry and view.ts uses them for the owner. Going back means navigating to a remembered URL and losing SPA state. Alt+Left does nothing (keyEvent has no history command). Claude in Chrome has back and forward.
Fix: add `back`, `forward` and `reload` actions, classified like navigate (and landing-checked).

browser-agent-12 (medium, ux) packages/desktop/src/main/web.ts:57-58, packages/server/src/plugins/boathouse-browser/tool.ts:477
Every Bot-tab download is cancelled with only a console.warn. There is no download tool or listing. A click or navigate on a file link returns "Done" or "The page could not be loaded (net::ERR_ABORTED)... Private, local and cloud-metadata addresses are refused", which is a misleading cause. The Bot cannot retrieve exports, CSVs or PDFs.
Fix: record a blocked or finished download per tab and surface "download blocked/saved" in the tool result. Optionally save into the Bot's uploads/library folder under the owner card.

browser-agent-13 (medium, reliability) packages/desktop/src/main/previewGuard.ts (cappedExpression), packages/desktop/src/main/botRelayShim.ts:356
evaluate runs the model's expression through `(0,eval)(...)` inside the page, so a page CSP without 'unsafe-eval' (Next/Helmet defaults, strict previews) fails with "content security policy forbids eval". Top-level Runtime.evaluate would bypass CSP. The most useful tool for coding agents is unusable on those apps.
Fix: send the expression via Runtime.evaluate directly, with a main-side serializer or Runtime.callFunctionOn and returnByValue, and cap in main.

browser-agent-14 (medium, missing_capability) packages/protocol/src/botRelay.ts:77-93, plugins/boathouse-browser/tool.ts:152-156
Preview accepts only http on localhost, 127.0.0.1 or [::1]. Dev servers on https (Vite basic-ssl, Next experimental-https, mkcert), `*.localhost` subdomains (multi-tenant apps, Rails, Portless) and ws/wss HMR for those are refused. AgentPreviews.allows (previewGuard.ts) is also http/ws only. A preview of a page that calls an API on a second localhost port stays blocked until that port is separately preview_opened. The failure shows only in console as "blocked...".
Fix: allow https on loopback hosts and *.localhost with the same port grant. Name the blocked port in the tool result.

browser-agent-15 (low, ux/perf) packages/server/src/plugins/boathouse-browser/session.ts:262, guard.ts:12
read_page prints each link's full href (up to 2048 characters, including tokens) for up to 200 elements. guard() then cap()s at 30 000 characters, which keeps the head and tail and silently drops the middle refs (ref numbers jump from e60 to e170). Link-heavy pages (search results, GitHub, news) lose elements, and token-bearing URLs reach the model. Names only help cover this.
Fix: show the path only (host if cross-origin, no query), and make the page size adaptive.

browser-agent-16 (low, missing_capability) session.ts:344-348, 407-426, tool.ts:133-135
Parity gaps against T3 previewAutomation. select takes one option (T3 takes values[]). There is no per-request network log (T3 NetworkEntry); console shows failed loads only. There is no recording. keyEvent cannot send "+" (`ctrl++` parses to a missing key), F-keys, Insert, or modifier arrows on special keys. wait_for has no case rule and max 15 s (T3 60 s). evaluate is preview only (accepted decision).

browser-agent-17 (low, reliability) packages/server/src/plugins/web/tools.ts:164-170
web_fetch always decodes the body as UTF-8 (ignores the charset header and meta tag), and when the 1 MB cap is hit for HTML it returns the cut text with no truncation note (`res.cut` is only used for PDFs). The model can summarise a cut page as complete. HTML comments containing `>` leak partial text through htmlToText.
Fix: decode by charset, and append "[page cut at 1 MB]".

## checkedOk
- SSRF: server checkUrl and guard proxy pin the resolved address; the desktop Bot session cancels every request through botRequestBlocked (incl. redirects, ws, subresources); private/metadata IPv4/IPv6/mapped/6to4 ranges covered.
- Stale refs: snapshotId, epoch (owner input bumps), tab binding and drag toRef are checked in refOf; per-turn tab context sanitises titles.
- Owner-tab hand-off: grants re-verified on every command (session, bank/money site, partition), upload/storage/cookie/dialog/emulation refused on owner tabs, takeTab refuses banks, grants revoked on run end, relay close and tab close; owner list scoped per Bot.
- Clipboard: paste/copy/cut key commands refused on all tabs; accepted execCommand risk is documented.
- Credential isolation: Bot partition per agent, cookie share goes by relay only, vault rows sealed, passwords scrubbed from tool results, sign-in fill is isolated-world and never submits, saved-password fill off for handed tabs.
- Relay: owner-only, bearer subprotocol, origin check, method allowlist on both ends, device pinning, replies accepted only from the target socket, mutating actions not retried after a disconnect.
- Preview: own in-memory partition, dead proxy with `<-loopback>` plus approved keys, app and MCP ports refused, grants end with the run, tainted run re-asks.
- Coding-session host: own gate re-run per call, tab set per session, handoff/take/give refused, Codex previews refused, outside-agent sessions get no browser.
- Dialog handling: dialog answer is checked against the approved message, beforeunload accept refused.

## notCovered
- view.ts and the live view/take-over UI path in the renderer (BotWebHost), plus tests under the e2e folder.
- chromeimport (index, sealed, logins, scrub), favicon/*, loginask/loginoffer details, and sitePermsMain; only skimmed.
- autofill (desktop) and botLoginCopy; htmlScope/htmlPages/preview.ts window wiring.
- Real Electron/Chromium behaviour (iframe AX, dialog blocking, Page.navigate errorText on downloads) was reasoned from docs and code, not run; 04, 07 and 12 carry that uncertainty.
- Open PRs #1513, #1518, #1519 and others were not diffed for overlap; none of the findings is known to be fixed by them.
