# GP-5: the PR and Issues pages live in the coding place

## What changed and why
- The cross-repo Pull requests and Issues pages now open from the Coding pane (two buttons above the composer) and from a coding session's "+" menu (`Pull requests (all)`, `Issues (all)`). GP-4 can then remove the footer links, Details launchers and chat-text PR hover.
- The per-session Pull request view no longer needs Dev mode. It stays greyed with a reason when the folder is not git or its origin has no forge, and a "Pull request" button joins the session header when the session has git, a branch and a forge (one shared `canPr` predicate).
- The ⌘K rows "Open pull requests" (new) and "Open issues" are listed only while a coding page is in front (GP-1's `frontScope`).

Finding ids: GP-5 findings 1 to 5. Design: audit-1219/design/general-purpose.md; spec: audit-1219/qa/fix-GP-5.md.

## Tests
- packages/desktop/src/test/panelSurfaces.test.ts (updated) and gpPalette.test.ts (new): 5 pass. With the parent surfaces.ts and issues/palette.ts they fail; restored and green.
- e2e/pr/feat-gp-5-prs-in-coding.spec.ts: large runs pass; small windows are skipped (chat covers the Stage).
- Round 2: the "+" Pull request row is now built from `canPr` (a git session with no branch says "This session has no branch yet"); new test "open iff canPr" fails with the round-1 surfaces.ts, passes now. panelSurfaces + gpPalette: 6 pass. e2e large-dark passes. `pnpm test:scoped --no-e2e`: 31 pass.
- Desktop typecheck clean; `pnpm test:scoped` unit tests all pass.

## Behaviour the owner will notice
- Pull request view opens without Dev mode; new header button; two small buttons on the Coding pane; ⌘K rows show only on coding pages.
- Until GP-4 lands, the footer links and Bot Details launchers remain.

## Screenshots
After shots (Playwright, the package's own window, large-dark; GP5_SHOTS=<dir> on the e2e spec):
- /Users/natejly/Desktop/personal-agent/audit-1219/shots/gp-5/after-coding-pane-large.png (Pull requests and Issues buttons above the composer)
- /Users/natejly/Desktop/personal-agent/audit-1219/shots/gp-5/after-session-header-large.png (session header with the new Pull request button)
- /Users/natejly/Desktop/personal-agent/audit-1219/shots/gp-5/after-session-header-small.png and after-coding-pane-small.png (900x600)
Round 4: the header's first row wraps as a whole. Title, switcher, chips and Open in editor stay on line one; the view buttons (Diff, Terminal, Files, Pull request, +, dock, info) are one non-wrapping group that drops together to a right-aligned second line when it does not fit. No staircase, no overlap, title not truncated, at both sizes. The e2e spec asserts this geometry (one line, no overlap, title not cut, inside the row). Not shot: Increase Contrast, Reduce Transparency, and a PrChip header (the fake session has no PR).
Before shots are not taken (the parent has neither control).

## Round 5: merged result, shots and proof
- The branch carries origin/build (05f2bb194) and NM-S1 (eda13ce37, still unmerged: GP-5 lands after it, so these commits come along until it lands). The merged header is GP-5's wrap rule combined with NM-S1's token swaps; NM-S1 does not touch the header rules. A third block at the end of tab.css (from build) also wraps the first row below a 760px container; it agrees with GP-5's rule, and the computed styles are flex-wrap wrap, row-gap 4px for the row and nowrap, flex 0 0 auto for `.ct-actions` (records in audit-1219/shots/gp-5/after-r5/).
- Shots on the merged head: audit-1219/shots/gp-5/after-r5/ (MANIFEST.md lists them). Large and 760x480, light and dark, Liquid Glass on and off, Increase Contrast, Reduce Transparency, a header with a PR chip, 12 pages and a long title. Real: window, Coding pane, header controls. Probes: the PR, pages and long title are injected into the session JSON (the fake gh has no PR), and the contrast and transparency html classes are set by hand (the harness cannot reach OS accessibility state).
- At 760x480 and large the title, chips and action group do not overlap and nothing is cut without an ellipsis.
- The spec now measures that widest header. With the first row nowrap (before GP-5) the geometry assertion fails at both sizes (`oneLine` false, `overlap` true, `inside` false); with the committed CSS it passes in small-dark, small-light, large-dark and large-light.
- Follow-ups, not GP-5: the transcript timestamp drawn over the "Config dir" line in the small window predates GP-5; the details panel's PR row overlaps the Link field when the PR label is long.

## Round 6
- Scoped run green (`pnpm test:scoped --no-e2e`: 133 pass, 0 fail). The 6 red design tests were build drift exposed by NM-S1's styles.css sweep; fixed in styles.css (off-grid px, literal durations to tokens, a neutral focus fill) and in the tests where the code moved (ComposerShell, 15 fps shimmer). They come along in this PR because NM-S1 is merged into this branch.
- Machine label in the session header shrinks with an ellipsis (tab.css). Details panel Pull requests row grows and wraps instead of overlapping the Link field (details.css).
- Spec adds `envCut` and a Details row check; with the built CSS patched back both fail, restored 4 pass.
- Shots: audit-1219/shots/gp-5/after-r6/ (MANIFEST.md). Same 760x480 window for every variant; glass off gives a wider 668 px panel there (the app's layout), so a 488 px probe crop is included. Before shots do not exist (the parent has neither control).
- Merge order: after NM-S1, or knowingly with its commits.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
