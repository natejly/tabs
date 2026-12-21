# BG-DD review main 5 (main session, fix/bg-desktop-design, 346ccd479)
Verdict: changes.

Review 4 (BG-DD-4.md) was the last of the four reviews in run wf_1aa65c94-aa5, so the main session judged it. Fix round 5 closes every blocking item below, and review 5 checks them.

## Blocking
1. **Merge origin/build.** The branch is 24 commits behind; it merges cleanly.
   - Run the guards, typecheck and `pnpm test:scoped --no-e2e` on the merged tree.
   - Re-check every build commit that touched a file this package converts: the composer, the toast, the PR plugins and stage.css.
   - If build moves again before you finish (INT-1225 is landing), merge it again. Never rebase.
2. **The fitted placeholder always keeps "Message <name>" whole** (review 4, blocking 3).
   - The fitter may shorten or drop only the hint after the name, never the name.
   - If "Message <name>" alone does not fit, keep it whole in the attribute and let it clip.
   - The aria-label keeps the full text.
   - **Unit test:** at 760x480, a long Bot name still leaves "Message <full name>" as the start of the attribute.
   - **e2e:** run the specs that rely on that prefix (users of e2e/fixtures.ts:373, plus canvas.spec.ts and genui.spec.ts) with `--project small-dark`, each with its own PORT, data root and user-data-dir.
3. **Pictures of the converted surfaces** (review 4, blocking 2; open since review 3). Each needs a real, seeded shot at 760x480 and at large size, and you open every one:
   - a sysline event (`.sysline.ui-btn`): seed one in the e2e mock transcript;
   - the Files breadcrumbs (`.fv-crumb`): open a file in the mock;
   - the ModelChip fallback link: set a fallback model in the mock;
   - `.ab-star` in its on state, and the bookmark edit bubble: open a page from the e2e local site server in a browser tab and bookmark it;
   - PR rows, and PrDetail with its `.pr-link` remove chips, labels and reviewers: seed PR data through the mock that the PR e2e specs use, if one exists.

   **Where the harness truly cannot reach a state, a probe is accepted instead,** as for LG-TABS's sheet tabs:
   - inject the component's exact markup and class names into the running app;
   - screenshot it at both sizes;
   - record the converted control's computed font size, padding, colour and border.

   Give each probe a one-line reason in the PR body.
   - Retake or delete pr-rows-min-dark.png, which is an empty 950x65 strip.
   - heavy.sh may queue for a long time. Wait for your turn: run the job in the background and check on it. Do not skip shots.
4. **PR body (prs/BG-DD.md).**
   - List each converted control, with the hover and press fills it now inherits (review 4, minor 2).
   - Say which pictures are real shots and which are probes.

## Decided by the main session
- **The stash toast** has a truncated title and overlaps the chat at 760x480. It looks the same before this package, so it is not this package's (review 4, minor 1).
- **Code-session shots at large size only are accepted.** At 760x480 the "Start coding" click times out on build too.
- **The ctx ring test** only greps the source. With the context-ring shot it is enough.
- Write files only with the Write and Edit tools (RULES.md rule 1).
