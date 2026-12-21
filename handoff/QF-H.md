# QF-H handoff (round 7, fix/qa-qf-h, merge commit 752bad785 plus any later commit; see git log)

Round 7 = merge of origin/build 64e5c75a4 into QF-H (review QF-H-merge.md). Rounds 1-6 hardening is untouched; spec is qa/fix-QF-H.md.

## What changed
- One conflict, packages/desktop/src/main/ipc.ts, two hunks, both resolved by keeping both sides:
  1. local-settings import line: build's `setSavedTheme` added; `confined` import from ./openInEditor kept.
  2. i18n import: build's `loadLocale` added; QF-H's `realOf` helper (realpathSync.native) kept right below it.
  Everything else (PrDetail.tsx, PullsTab.tsx etc.) auto-merged.
- ipc.ts file-path handlers, checked after the merge:
  - desktop:startFileDrag: confined() by real path (QF-H, unchanged).
  - desktop:openInEditor: confined via openInEditor `real: realOf` (QF-H, unchanged).
  - desktop:revealPath: only existsSync, reveals in Finder, reads no content; left as is (decision).
  - desktop:downloadFile (build, allowed in pop-outs) and desktop:readTextFile: were lexical only (fileOps.ts `allowed`). NOW real-path judged: `allowed(file, roots, real)` returns the resolved path; copyToDownloads/readTextFileCapped take `real`; ipc passes `real: realOf`.
  - desktop:saveDelivered/revealDelivered/stageDrag (delivered.ts): take names and data, write under userData/Delivered; not touched.
  - QF-C1 Library/HTML routes are server-side, not ipc.ts file handlers; no ipc path change.
- New test src/main/fileOps.confine.test.ts (symlink in root to outside file: read and download refused).

## Commands (all through heavy.sh, node v22.23.5 on PATH)
- Pass: `HEAVY_SLOTS=3 sh heavy.sh pnpm -C packages/desktop exec tsx --test --test-timeout=120000 src/main/fileOps.confine.test.ts src/main/openInEditor.test.ts src/test/fileLink.test.ts` -> 11 pass, 0 fail (/private/tmp/claude-501/qfh7-a.log).
- Failure proof: `git checkout d35808383 -- packages/desktop/src/main/fileOps.ts`, same test -> 0 pass, 1 fail (/private/tmp/claude-501/qfh7-fail.log); restored with `git checkout HEAD --`, tree clean.
- Desktop typecheck log: /private/tmp/claude-501/qfh7-tc.log. Further runs: see the spec "Round 7" section.

## Pitfalls
- Machine under memory pressure: heavy.sh waits many minutes ("pressure not normal"); the 120 s Bash timeout moves jobs to background, so poll the log with Monitor.
- macOS sed: `sed -i` needs a suffix argument; use the Edit tool instead.
- The ipc.ts conflict markers are gone; grep for `<<<<<<<` returns 0.
