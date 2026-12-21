# browser-agent verified (origin/build fcaede318, read-only)

Confirmed: 01 (high), 02, 03, 05, 06, 08, 09, 10, 11 (medium), 12, 14, 15, 16, 17 (low)
Uncertain: 04 (medium), 07 (medium), 13 (low, leans refuted)
Refuted: none. No new verifier findings.

- 01 confirmed, high. tool.ts tab_new returns on B.go error or landing() blank with no "tabId" first line; browsermcp.ts:329 only registers tabs from that line; browsermcp.ts:239 refuses unnamed tabs and :248 refuses tab_new at 6 live tabs (live counts the Bot's tabs too). navigate with no tab becomes tab_new (:243), so every retry leaks one. Session browser is dead until the session ends. Correction: for the Bot's own chat the LRU victim logic closes leaked tabs, so impact is coding sessions only.
- 02 confirmed, medium. popups.ts:153 comment states Bot popups stay Bot-session popups by design; popupGesture preload counts CDP trusted clicks; botRelayShim has no popup target registration (targets set at :238,316,342 only). Bot is blind to the window. Doc gap rather than regression.
- 03 confirmed, medium. browsermcp.ts:86 returns for any engine except claude-code and codex; cursor-cli/grok-cli query.ts report mcp_servers: []. The Bot's own browser still works, so medium.
- 04 uncertain. getFullAXTree has no frameId (session.ts:253); whether same-process/OOPIF iframe content is included is Chromium behaviour. Partly wrong: wallOf selectors match iframe elements in the top DOM, so recaptcha/hcaptcha/turnstile embeds ARE detected. Experiment: fixture with same-origin and cross-origin iframe containing a button, read_page in Electron webview.
- 05 confirmed, medium (click/hover/drag are ref-only, single left click; session.ts:305-330).
- 06 confirmed, medium (scroll = window.scrollBy only, returns "Scrolled.", session.ts:434).
- 07 uncertain, medium. go() polls Runtime.evaluate up to 100x with relay callMs 30 s and no signal (session.ts:441-446, relay.ts:17). Real only if an onload alert() blocks Runtime.evaluate in Electron. Experiment: page with onload=alert(1), time navigate.
- 08 confirmed, medium. click = DOM.getContentQuads centre then mouse events, no DOM.getNodeForLocation; factsOf only in prepare (tool.ts:95).
- 09 confirmed, medium. classifyControl (computer/password.ts:10) has login/payment/SEND_VERBS only; policy.classify never uses kindOf unnamed-button or iframe rules; skipApproval true for allowed site without _sensitive (tool.ts:278).
- 10 confirmed, medium. prepare marks owner tabs _allowed true (tool.ts:139) so landing treats a click as moved; blank() runs B.go(about:blank) and Page.navigate is in OWNER_TAB_METHODS. Contradicts bot-tabs-handoff.md item 3.
- 11 confirmed, medium (ACTIONS list tool.ts:28 has no back/forward/reload).
- 12 confirmed, low. web.ts:59 cancels Bot downloads with console.warn only; documented as intended, silent to the Bot.
- 13 uncertain, low. previewGuard.ts:70 wraps with (0,eval); boundedEval already maps CSP errors, so author knew. V8 Runtime.evaluate defaults allowUnsafeEvalBlockedByCSP to true (from memory, not run), so likely not reproducible. Experiment: preview a page served with script-src 'self', evaluate "1+1".
- 14 confirmed, low. isPreviewOrigin http + three hosts only (botRelay.ts:77); asserted by tests; the gap is that a blocked second port only logs to console.
- 15 confirmed, low (200 elements x up to 2048-char hrefs vs cap 30k head+tail, guard.ts:7).
- 16 confirmed, low. keyEvent "ctrl++" splits to ["ctrl"] and throws Unknown key; no F-keys; select takes one value; wait_for max 15 s is documented.
- 17 confirmed, low. tools.ts:160 res.body.toString('utf8'); res.cut only honoured for PDFs.

Spot checks of "sound" claims: (a) clipboard: keyCommandsDenied restricts `commands` to selectAll/undo/redo for every tab (botRelayShim.ts:307, botRelay.ts KEY_COMMANDS); holds. (b) dialog: server run() compares approved message to live dialog (tool.ts:536), main refuses beforeunload accept and a missing dialog (botRelayShim.ts:435-441); holds, only a sub-millisecond gap between status read and handle.

Repro sketches
- 01: tabs.test.ts, fake cdp where Page.navigate returns errorText; drive browsermcp callIn navigate 7 times; assert 7th is not "close one of yours" and h.tabs/ Target.closeTarget count = 0 leaked.
- 10: tabs.test.ts, owner tab handed, click lands on unlisted host; assert no Page.navigate about:blank sent to owner target.
- 08/09: policy.test.ts: classify('click', {target:{text:'Delete repository'}}) should be sensitive; session test with overlay element asserting hit-test.
- 17: tools test with Latin-1 fixture and 3 MB body; assert cut note.
