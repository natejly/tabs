QF-C1: Library and HTML content trust

## Summary

- content-01 and sec-1-02 (high, medium): a Library page, or an HTML file opened from Finder, could read its sibling files and send them out. Every document served from the `tabspage` scheme now carries a strict Content-Security-Policy (`pageCsp(false)`), and a request filter cancels everything but `tabspage:`, `data:` and `blob:` unless the owner turns on "Allow internet for this page". WebRTC UDP is off for file pages, and a link or window out of a file page needs a real click plus an "Open link?" dialog with the whole address.
- sec-1-04: `jsonForScript` (protocol/src/scriptjson.ts) escapes JSON embedded in inline scripts (sign-in and prompt sheets, canvas shells, the PDF export page), so `</script>` in sheet text cannot break out.
- content-02, content-03, content-04: PDF and image viewers reload when the file is rewritten; `html preview` fences run their scripts in a no-network sandbox (`canvas://s/<hash>/1` with its own policy); the UI guide's `tool_search` line loads `ui_render`, `ui_edit` and `ui_components`.
- content-05, content-07, content-10: HTML thumbnails no longer go to Quick Look; `cleanCss` is no longer bypassed by CSS escapes and tokenizes `url()` properly; a failed thumbnail is retried after 60 s.
- sec-3-08: the stored app view cap is 2 MB (an oversize view throws a clear message; the Bot still gets the text result).
- Round 9 (integration guards G-05 and G-16): the network switch keeps its 12 px size and its text, and its tooltip is now the app's Tip component instead of the native tooltip.

## What the owner will notice

- File pages show an "Allow internet for this page" switch in the toolbar, off by default. It is remembered by the SHA-256 of the file's bytes, so an edited page loses it again. A page with the switch on gets its own origin and serves only its entry file.
- Links out of a file page ask "Open link?" with the full address; a script alone cannot open a tab.
- The network switch keeps its 12 px size and its text. Its tooltip is now the app's styled Tip instead of the native tooltip (same words, slightly different look).
- `html preview` blocks in chat and documents now run their inline scripts, with no network access.
- Open PDF and image viewers reload when the file is rewritten; HTML files in the Library grid show a file icon or an offline thumbnail, never a Quick Look one.

## Tests

- `packages/desktop/src/test/htmlCsp.test.ts` (18 tests, pins every CSP directive, the escape decisions, hash list, snippet policy), `privatePopupAllow.test.ts`, `officeSandbox.test.ts` (the `url()` tokenizer test fails on the parent: 9 pass, 1 fail), `viewerHeader.test.ts`, protocol `scriptjson.test.ts`, `genui.test.ts` and `mcp-apps.test.ts` (2 MB cap).
- e2e `e2e/pr/feat-html-files-as-pages.spec.ts`: CSP, a net-on page keeps its network after a prevented navigation, WebRTC UDP with a listener. Last run in round 7: 8 passed, 0 failed. It was not re-run in rounds 8 and 9 (a CSS value and a tooltip wrapper changed).
- Round 9 proof: with the parent versions of `addressbar.css` and `WebToolbar.tsx`, `native-mac-guards.test.ts` gives 25 pass and 2 fail (G-05, G-16); with the fix, `native-mac-guards`, `htmlCsp` and `privatePopupAllow` give 48 pass, 0 fail.
- `pnpm -C packages/desktop typecheck`: exit 0. `pnpm test:scoped --no-e2e`: exit 0.

## Review

- audit-1219/qa/reviews/QF-C1-1.md to QF-C1-7.md (changes), QF-C1-8.md (pass at 1b135b238), QF-C1-int1223.md (integration note: two native-Mac guards, G-05 and G-16) and QF-C1-9.md (pass at 8b5a2b765).
- Review 9 covered head 8b5a2b765, which is the branch head. It is 0 behind build with a clean merge.
- **Integration (INT-1226).**
  - Tested merged on build 05f2bb194 with seven other packages; the merged tree is b7e9537ec.
  - No test fails only on the merged tree. htmlCsp passes 19/0.
  - The feat-html-files-as-pages and fix-browser-theme-active-tab specs pass (small-dark).
  - It lands as a merge commit pinned to 8b5a2b765. QF-H's merge round for ipc.ts follows.

## Notes

- For the QA round: a real Electron run on its own port and temp data (a Library page that reads a sibling and tries to send it out; the switch, edit, relaunch, Finder-opened HTML; link clicks and `target=_blank`; `html preview` fences; PDF and image rewrite; `</script>` in a sign-in sheet; an MCP view over 2 MB). Not verified here: the gesture preload on a real webview guest and the toolbar switch layout.
- By decision: a PDF opened as a file page gets no switch (no HTML); a net page's relative assets do not load (isolated origin, entry file only).
- The Quick Look test failure also exists on build.
- Full detail per finding: audit-1219/qa/fix-QF-C1.md.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
