# TAB-4 main-session note for round 5 (feat/tab-4-engine-editors, 63299d885)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 07:05. TAB-4 used its four reviews in the TAB scheduler run wf_11fad2de-4cd, and review 4 (qa/reviews/TAB-4-4.md) found nothing wrong in round 4's clip code. The round stopped on the base:
- the branch is 63 commits behind build, and its slots.test.ts conflicts with build;
- the scoped tests, the e2e spec and the failure proof were not re-run on a current base.

TAB-5 to TAB-10 all wait on TAB-4.

## Order

This round starts when TAB-3's merge round has passed (qa/reviews/TAB-3-merge.md). TAB-3's new head then carries:
- build 64e5c75a4;
- INT-3b and INT-3a (TAB-3 is now stacked on them);
- the slots.test.ts and builtin.ts conflict resolutions.

## Blocking

1. **Merge TAB-3's new head**, then origin/build if build has moved again. Make merge commits; never rebase.
   - For slots.test.ts and builtin.ts, take TAB-3's resolution.
   - Name every combined hunk in the handoff note.
2. **On the merged head, run:**
   - the desktop typecheck (node and web) and the server typecheck;
   - `pnpm test:scoped --no-e2e`. Its server part includes plugins/inline-complete/strategy.test.ts, which TAB-3's round explains or fixes; it must pass here too;
   - e2e/pr/tab-1-markdown-editor.spec.ts, three times with small-dark and once with small-light. Every run must pass all its tests. Rebuild the desktop first (electron-vite build) and after any failure proof;
   - the round-4 failure proof again: cm.ts from its parent, then the composer e2e must fail.
3. **"One line" must not drop a next-line suggestion.**
   - Today, with Next-line suggestions set to One line, `sanitize` drops an answer that starts with a newline. Every review since review 1 noted this.
   - It hits exactly what the owner asked for ("tab auto complete ... for like the next line").
   - With One line, an answer that starts with a newline shows its first non-empty line as the ghost on the next line. Composers keep their "one extra line at most" rule.
   - Test both settings with an answer of the form newline, then code. The One line test must fail on 63299d885.
4. **A pause whose `until` has passed must end without a reload.**
   - Today the daily cap's pause, whose `until` is midnight in the owner's time zone, keeps completions off until the app reloads.
   - Once the injected Clock passes `until`, the next edit may request again.
   - Test with the Clock. The test must fail on 63299d885.
5. **Changes made by code must clear the ghost.**
   - Programmatic doc changes do not call `engine.changed()`. Examples: a value set from code, the composer cleared after Send, a template inserted.
   - Either call it on those paths, or have the engine see every doc change.
   - Test: a ghost is shown, then the doc changes from code. The ghost is gone, and Tab does not accept stale text. The test must fail on 63299d885.
6. **Measure clipGhost while typing.**
   - It does a getClientRects binary search, which forces layout on each update while a ghost shows.
   - Type through a three-line ghost at 760x480, with glass on.
   - Record the median and p95 time of the update step in the handoff note.
   - If p95 is over 4 ms, measure again only when the ghost text or the field width changes, and show the new numbers.
7. **The e2e flakes must not recur.**
   - Review 3 and round 4 each saw a first-run flake: the "Working" status wait in the held-turn composer test, and `.ui-scrim` catching the Library click.
   - Fix the waits, for example wait until the overlay is gone. Never use `force` or a fixed sleep.
   - The three small-dark runs in item 2 show it.

## Stay minor (list them in P/audit-1219/prs/TAB-4.md)

- Undo of an accept shows the cached ghost again. Common editors do the same.
- `}onPasteCapture=` spacing. Fix it in passing.
- Host-order tests 1, 2 and 5 check the source text.
- `toDOM` reads the padding once.
- There is no ellipsis when the cut falls between pieces.

## Also

- In the PR body, say that TAB-4 lands after INT-3a, INT-3b and TAB-3, in that order.
- Update the handoff note P/audit-1219/handoff/TAB-4.md.
- Write files only with the Write and Edit tools.
- Heavy jobs and Electron go through heavy.sh (HEAVY_SLOTS=2 for Electron and Playwright), with your own PORT, BOATHOUSE_DATA_ROOT and --user-data-dir.

## For review 5

- Re-run the e2e spec yourself with small-dark.
- Check each new test's failure proof.
- Read the clip measurements.
- Check the merge against TAB-3's new head.
