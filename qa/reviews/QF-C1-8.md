# QF-C1 review 8 (fix/qa-qf-c1, 1b135b238)
Verdict: pass.

## Base
`git rev-list --count HEAD..origin/build` is 0 after `git fetch origin`; `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree ed4cbeb65).

## Closed (review 7 blockers)
1. content-07 (cleanCss bypassed by quoted url() holding `)` or an escaped quote): closed. `scrubUrls` read in full and probed (below). The four review-7 strings, plus the escape-spelled one, now come back stripped with `blocked > 0`.
2. Server typecheck (`pnpm -C packages/server exec tsc --noEmit`, heavy.sh): ran to the end, exit 0.
3. Added test proof: officeSandbox.test.ts "quoted url() holding a paren or an escaped quote is tokenized, not skipped" fails with officeSandbox.ts at f69165c48 (9 pass, 1 fail, that test), passes at HEAD. Tree restored, `git status` clean.
   - e2e/pr/feat-html-files-as-pages.spec.ts was not touched in round 8 (only a renderer CSS helper and its test changed) and I did not re-run it. Review 7 did not find a problem in it, and the fixer reports 8 passed after the round 7 merge. Judged outside this round's change.

## Probes (data only, passed straight to `cleanCss`, nothing executed)
22 hostile sheets, each checked for the host `e.com` in the output:
- raw newline inside a quoted url followed by a real url
- an unterminated string followed by a quoted url
- quoted url with `)` or `\"` inside, with a tab before it, with a comment before the quote, with a backslash-newline before the quote, with a NUL before the quote
- `u`, `\75\72\6c` and `\55RL` spellings of url
- a safe `data:image` url followed by an external url, and a `data:` string with `\"` followed by an external url
- `--u:` custom property, `@font-face src`, `cursor`, `content`
- `image-set("..)..")`, `-webkit-image-set`, `src("..)..")`
- an unquoted url with spaces

21 of 22 returned a sheet with no `e.com`. The one that kept it is `image("https://e.com/a)b")` (the CSS Images 4 `image()` function). Chromium (Electron) does not implement `image()`, so nothing is fetched. It is a minor item below, not a blocker.

The scanner re-scans from the end of each consumed region and keeps a url only if it parsed cleanly and starts with data:image/, blob: or `#`. Where it reads a string differently from a browser (for example a raw newline), the result is over-blocking, not a leak.

## Verification (my own runs, all finished)
- `pnpm -C packages/server exec tsc --noEmit` via heavy.sh: exit 0.
- `pnpm -C packages/desktop typecheck` (tsconfig.node then tsconfig.web) via heavy.sh: exit 0.
- `pnpm test:scoped --no-e2e` via heavy.sh: groups of 60 (59 pass, 1 fail), 1 (pass), 49 (pass). The one failure is thumb.test.ts "pdf and docx first page via Quick Look (macOS only)".
  - This failure is pre-existing: the spec records the same failure on origin/build, and reviews 5 to 7 saw it. Not touched by this package's round 8 (only officeSandbox.ts and its test changed).
  - My own check against origin/build (thumb.ts and thumb.test.ts checked out from origin/build, then restored) never got a heavy.sh slot (level 2 pressure for about 20 minutes), so I stopped that run by PID and restored both files. I did not see that comparison finish. The failure is in a macOS-only Quick Look test, in files that round 8 did not change, so I do not count it as a blocker.
- officeSandbox.test.ts together with my probe (heavy.sh): 10 existing tests pass, the probe failed only on the `image()` line.

## Scope
Round 8 changes two files: officeSandbox.ts and officeSandbox.test.ts. Nothing else. No owner-visible behaviour change beyond fewer external CSS urls surviving in Office previews.

## Minor
- `image("https://...")` is not stripped by cleanCss. Chromium ignores it. Adding `image\(` to the strip list next to `src(` and `paint(` would close the class cheaply.
- `image-set(` / `src(` strip uses `[^)]*`, so a `)` inside a quoted string leaves a short tail of text (`b" 1x)`) in the sheet. The external URL is gone. Harmless.
- Carried from review 7 and unchanged: DNS-only leaks (dns-prefetch) are not stopped by CSP or webRequest; an oversize first embedded `ui://` resource aborts the whole view.

## Commands
- `git fetch origin`; `git rev-list --count HEAD..origin/build` (0); `git merge-tree --write-tree --name-only origin/build HEAD` (clean).
- `git show 1b135b238` and a full read of officeSandbox.ts lines 20 to 100.
- Probe `src/test/zzprobe8.test.ts` written, run with officeSandbox.test.ts under heavy.sh (tsx --test, 120 s timeout), then removed.
- `git checkout f69165c48 -- officeSandbox.ts`, test run (fails as above), `git checkout HEAD -- officeSandbox.ts`.
- tsc server, desktop typecheck, `pnpm test:scoped --no-e2e`, all via heavy.sh.
- Final `git status --short` is empty at 1b135b238. No commit, no push.
