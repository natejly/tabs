# BG-DD review 3 (fix/bg-desktop-design, 2e839e868)
Verdict: changes.

## Closed items
- Base: 0 commits behind origin/build; `git merge-tree --write-tree` clean (tree 914976cb).
- Review-2 blockers 1 (GroupBubble duplicate useDismiss: file now has no diff vs build) and the capture spec in the product tree (gone) are closed. git status clean.
- 5 owned guard files (design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards), heavy.sh tsx --test --test-timeout=120000: 74 pass, 0 fail.
- `pnpm typecheck` (node and web configs): clean. `pnpm test:scoped --no-e2e`: 67 pass, 0 fail.
- Failure-without-fix was proven in review 2 on the same renderer diff; not re-run this round (renderer sources unchanged except the merge).

## Blocking
1. **Message thumbnail regression (MessageThumbs.tsx, styles.css `.thumb-btn.ui-btn`).** The button is `<Button size="sm">`. `.ui-btn.sm { height: 28px }` (primitives.css, loaded after styles.css) ties on specificity (0,2,0) with `.thumb-btn.ui-btn { height: auto }` and wins. The thumbnail is cut to 28px and the caption "Here is a picture" now draws over the picture. Evidence: prs/BG-DD-shots/after/message-thumbs-large-light.png (text overlaps image) against before/message-thumbs-large-light.png (image above text). Same in message-thumbs-window-min-dark. Fix: drop `size="sm"` (the handoff says this was the rule for equal-specificity cases) or raise the rule to `.thumb-btn.ui-btn.sm`; add a test or screenshot that shows the thumbnail height.
2. **Composer row overflows at 760x480 once the stash count is shown (ComposerStash.tsx, composer-shell.css).** Converting to `<Button size="sm">` puts the count inline beside the icon (before, it wrapped under the icon), and the 28px round `.cshell-icon` is now too narrow. The "2" touches or crosses the circle's edge (after/stash-toast-window-min-dark.png), and the row gets about 32px wider. In after/message-thumbs-window-min-dark.png and after/image-annotator-swatches-window-min-dark.png the chat is scrolled sideways: the composer "+" is cut off at the left edge and message text is clipped ("his model can't read images"). The before shots are not shifted. Fix: size the stash button for icon plus count (pill, `width:auto; min-width:28px; padding:0 6px`) or put the count in an absolutely positioned badge, then re-shoot at 760x480 with attachments and a stash count.
3. **Not verified: surfaces the package changes have no real picture.** Per the spec's own list, PR rows (`.pr-main`) and PrDetail remove (`.pr-link`), file crumbs (`.fv-crumb`), thread chip (`.md-chip`), model fallback link, `.ab-star` edit bubble and the context ring were not captured. The "event-line-sysline" and "context-ring" shots show neither a sysline nor a ring. Given blocker 1 (a Button size and specificity tie nobody saw), these are exactly the risky conversions. Seed them (mock gh data, open a file, a thread link) and capture at 760x480 and large.
4. **Composer placeholder clipped at 760x480** ("Message Tabby: Enter que|" cut mid-word at the field edge, after/banner-and-toast-window-min-dark-nokeys.png). It also appears in before, so it is not a regression, but the brief makes clipped text on the package's surface blocking. Add an ellipsis (text-overflow on the placeholder) or shorten it.

## Minor
- Specificity ties with primitives.css: `.ui-btn.ghost:hover:not(:disabled)` and `:active` (0,4,0) beat or tie with the package's own hover rules, which load earlier (`.sysline.ui-btn:hover` background none, `.ab-chip .ui-btn:hover`, `.md-chip`, `.bh-toast-dismiss`, `.reply-chip .ui-btn`). Result by CSS reading (not captured): hover and press fills now appear on sysline, thumbnails, `.pr-main`, `.ct-sha` and fallback links, and the toast hover tint changes. The PR mentions "shared Button hover" generally; list these.
- Not-mine shots problems seen: the stash toast title is truncated and duplicated by its body, and a half-hidden second toast card shows behind it at 760 (same before). Reply chip text overflows its box at 760 (same before).
- The `banner-and-toast` shots show a banner but no toast.

## Commands run
- git fetch origin; rev-list HEAD..origin/build (0); merge-tree (clean).
- heavy.sh tsx --test (5 files): 74 pass. heavy.sh pnpm typecheck: clean. heavy.sh pnpm test:scoped --no-e2e: 67 pass.
- Read all after shots that carry the claims plus the matching before shots (banner, toast, stash, reply chip, thumbs, annotator, bookmarks bar, address bar, sysline, context ring). No probe files written; nothing committed or pushed.
