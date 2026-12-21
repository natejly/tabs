# QF-C1: Library and HTML content trust (PR #1770)

Findings: content-01, sec-1-02, sec-1-04, content-02, content-03, content-04, content-05, content-07, content-10, sec-3-08.

## What changed and why
A Library or Finder-opened HTML page can no longer read its folder and send it anywhere: strict CSP on every document, a request filter that cancels all but tabspage:, data: and blob: unless the owner flips "Allow internet for this page" (off by default, remembered by the file's hash), WebRTC UDP off, links out need a real click plus an "Open link?" dialog with the whole address. `html preview` fences run scripts in a no-network sandbox. Also: `jsonForScript` for inline JSON, viewers reload on rewrite, HTML thumbnails no longer go to Quick Look, cleanCss escape bypasses, thumbnail miss expiry, 2 MB cap on stored app views. Full detail: audit-1219/qa/fix-QF-C1.md.

Round 5 (review 4): a prevented navigation (link click, `location=`, cancelled prompt) no longer removes the internet from a net-on page (shut on did-start-navigation only, restored on did-stop-loading when nothing committed); the link-cooldown map is pruned through one writer that hooks the guest's destroyed event; e2e deflaked.

## Tests
- packages/desktop/src/test/htmlCsp.test.ts (18 tests; the two new round-5 tests fail on the previous source, pass now).
- e2e/pr/feat-html-files-as-pages.spec.ts (net-on page keeps its network after a prevented navigation, CSP, WebRTC UDP).

## Behaviour the owner will notice
- File pages show an "Allow internet for this page" switch, off by default; an edited page loses it again.
- Links out of a file page ask "Open link?" with the full address.

Round 6: popups.ts no longer imports pageDialogs (import cycle through web.ts that broke privatePopupAllow.test.ts); web.ts injects confirmFileLink as `confirmLink`. Tests: privatePopupAllow + htmlCsp 21 pass, 0 fail (3 fail on the previous code). Desktop typecheck clean. The e2e spec feat-html-files-as-pages was not run (heavy.sh starved); rerun before merge.

Round 7: merged origin/build (conflict in mcp-apps.test.ts resolved, keeping QF-D1 imports and the 2 MB view cap tests). Typecheck server, protocol and desktop clean; mcp-apps 18 pass, htmlCsp + privatePopupAllow 21 pass; e2e feat-html-files-as-pages 8 passed, 0 failed.

Round 8: cleanCss tokenizes url() properly (quoted strings with escapes and parens, unquoted to the first close paren); anything not data:image/, blob: or a fragment is stripped, malformed arguments are removed. New officeSandbox test fails on the parent code (9 pass, 1 fail) and passes with the fix (10 pass). Server and desktop typecheck clean.

Round 9 (INT-1223 guards): merged origin/build (conflicts in main/ipc.ts and main/pageDialogs.ts, both sides kept). G-05: `.wtb-net` font size is now `var(--t-12)` (same 12px, no visible change). G-16: the internet-switch tooltip uses the Tip component, same text, instead of a `title=` span. native-mac-guards fails 2 (G-05, G-16) before the fix and passes after, no limit changed. No screenshots: the text size is unchanged.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
