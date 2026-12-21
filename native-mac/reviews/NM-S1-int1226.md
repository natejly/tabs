# NM-S1 integration note (feat/native-mac-nm-s1, eda13ce37)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 06:14, after INT-1226 (P/audit-1219/recovery/INT-1226.md).

## What INT-1226 found

**One regression, caused by NM-S1:** uiReference.test.ts "docs/ui/REFERENCE.md is current".
- It fails 3 of 3 on the merged tree, and on a tree of build plus NM-S1 alone. It passes 3 of 3 on build.
- The error: "docs/ui/REFERENCE.md is stale: run `pnpm ui:ref` and commit it".
- The generated table gains `--fs-0` to `--fs-5` and loses `--t-10` and others.
- Logs: /private/tmp/claude-501/i26-m-file-uiref-<n>.log.

**Everything else passed:**
- the sweep check on the merged tree (0 files would change);
- native-mac-guards.test.ts, 27/0 on three runs;
- design-tokens.test.ts at 26/4 with the same four names as build, so pre-existing;
- nm-s1-layout and nm-s1-sweep.

**The WIP snapshot commit 896fd2b85** holds 43 CSS files, all this package's own work. A scan of its added lines for secrets found only a CSS comment that contains the word "token". It is accepted. History is not rewritten.

## Blocking

1. **Merge origin/build 64e5c75a4.**
   - Since INT-1226, build gained QF-A (#1767), QF-C1 (#1770), INT-2 (#1812), BG-SV2 (#1813), BG-SV3 (#1814) and GP-2 (#1815).
   - Run `git fetch origin`, then merge with a merge commit. Never rebase.
2. **Regenerate REFERENCE.md.**
   - On the merged head, run `pnpm ui:ref`. Commit docs/ui/REFERENCE.md in its own commit.
   - Read the diff: it must show only NM-S1's token changes.
3. **No removed token may still be in use.**
   - For each token the regenerated table removes, `git grep -n -- 'var(--<name>'` in packages/desktop/src must return nothing.
   - List the removed tokens and the grep results in the handoff note.
   - A hit is a style that silently lost its value: fix it.
4. **On the merged head, run:**
   - uiReference.test.ts three times;
   - native-mac-guards.test.ts;
   - design-tokens.test.ts, which should give 26/4 with the same four names as build;
   - nm-s1-layout and the root scripts/nm-s1-sweep.test.mjs;
   - `node scripts/nm-s1-sweep.mjs --check`, which must report 0 files;
   - the desktop typecheck;
   - `pnpm test:scoped --no-e2e`.

## Also

- In P/audit-1219/prs/NM-S1.md, add the REFERENCE.md regeneration, and the WIP snapshot commit with its secret scan.
- Update the handoff note P/audit-1219/handoff/NM-S1.md.
- Write files only with the Write and Edit tools.

## Follow-on effects

GP-5, whose round 5 is running, and NM-S2 both merged NM-S1's earlier head eda13ce37. Once this round passes, they merge NM-S1's new head. pkg-common.md now has the REFERENCE.md rule for every package that changes styles.css or ui.tsx.

## For review 6

- Run uiReference.test.ts yourself.
- Re-run `pnpm ui:ref` on the head and confirm `git status` stays clean.
- Check the removed-token grep.
