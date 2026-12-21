# QF-C1 review 7 (fix/qa-qf-c1, f69165c48)
Verdict: changes.

## Base
Current: `git rev-list --count HEAD..origin/build` is 0; `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree f518b289e). Review 6 blocker 1 (stale base, mcp-apps.test.ts conflict) is closed.

## Closed
- Stale base and conflict: see above.
- Desktop typecheck (`pnpm -C packages/desktop typecheck`, tsconfig.node then tsconfig.web, via heavy.sh): ran to the end with no error output and no ELIFECYCLE.
- `pnpm test:scoped --no-e2e` (my run, includes my probe file): the branch's own tests pass; the only failure is thumb.test.ts "pdf and docx first page via Quick Look (macOS only)" (image/svg+xml vs image/png), which the spec records as failing the same on origin/build. I did not re-run it against build.
- Policy decisions (probe, data only): `pageRequestVerdict` cancels https/wss/ftp/file:/javascript:/about:/filesystem: and unknown tabspage tokens for a net-off page, and for a net-on page only http(s)/ws(s) go to `check`; `mayServe`, `stillNet`, `withNetAllowed` and `GuestNet` (start after commit, settle while loading, unknown id) behave as the spec says; `pageCsp(false)` contains no http:/https:/ws:/`*` source.
- The remaining claims were read in the diff and look consistent. Claims I read and did not run: CSP on every document type, entry-only serving for net pages, hash re-check on serve, WebRTC policy, gesture plus confirm for links, snippet CSP and sandbox (no same-origin), jsonForScript use, thumb (no Quick Look for html, `file4-` key, 60 s miss expiry), view cap (callers in mcp/app.ts postApp and claude-code/mcpapps.ts onResult are inside try/catch).

## Blocking
1. content-07 (cleanCss) is still bypassed. Probe (data in a test, passed straight to `cleanCss`):
   - `a{background:url("https://e.com/a)b")}` returns the sheet unchanged, `blocked: 0`
   - `a{background:url('https://e.com/a)b')}` unchanged
   - `a{background:url("https://e.com/a\"b")}` unchanged
   - `a{background:u\72l("https://e.com/a)b")}` unchanged (escape plus quoted paren)
   Cause: the url() pattern `url\(\s*(['"]?)([^)'"]*)\1\s*\)` cannot match a quoted URL that holds `)` or an escaped quote, so the external URL is not stripped. The decode loop added this round feeds the same weak pattern. The renderer's CSP (`img-src 'self' data: blob:`, DocxViewer.tsx comment) is a second layer, so I rate it medium, but content-07 is "cleanCss bypassed by alternate spellings" and these are alternate spellings. Fix direction: tokenize url( properly (a quoted string with escapes, or unquoted to the first `)`), or after reading the sheet reject any `url(` whose argument is not data:/blob:/#, and add these four strings to the officeSandbox test.
2. Not verified: server typecheck (`pnpm -C packages/server exec tsc --noEmit`). The run was queued in heavy.sh (pressure level 2) for the whole review and never started. The server changes are small (mcp/app.ts, approutes.ts, routes.mcpapps.ts, thumb.ts, sandboxRender.ts, pdf.ts), but I did not see it finish, so by the brief this blocks. The fixer reports it clean in round 7.
3. Not verified: the added tests were not proved to fail without their fixes in this review (heavy.sh queue); also e2e/pr/feat-html-files-as-pages.spec.ts was not re-run by me (Electron needs HEAVY_SLOTS=2 and never got a slot). The fixer reports 8 passed after the merge. Re-run both when load allows.

## Minor
- `embeddedView` / `fetchView`: an oversize `ui://` resource now throws, so a too-large first embedded resource aborts the whole view instead of letting a later valid embedded resource be used (`??` is skipped on throw). Only logged; the Bot still gets the text.
- DNS-only leak (dns-prefetch of a hostname carrying data) is not stopped by CSP or webRequest; the fixer's live probe counted only TCP connections. Not tested by me; follow-up class for QF-A2/QF-C, not a blocker.
- Quick Look pdf/docx test failure on this branch is not compared against origin/build by me.

## Commands
- git fetch origin; rev-list count 0; merge-tree clean.
- `pnpm test:scoped --no-e2e` (heavy.sh, HEAVY_SLOTS=3): 60 + 1 + 50 tests; one failure, the Quick Look pdf/docx test (the other 49 in the third group include my probe; the cleanCss probe is the one that failed, quoted above).
- `pnpm -C packages/desktop typecheck` (heavy.sh): finished, no errors.
- `pnpm -C packages/server exec tsc --noEmit` (heavy.sh): never admitted.
- Probe file src/test/zzprobe7.test.ts written, then removed; `git status --short` is empty at f69165c48. No commit, no push.
