# GP-5 after-r5 shots (merged head: origin/build 05f2bb194 + NM-S1 eda13ce37 + GP-5 round 5)

Every file below was opened with Read before it was listed. Shots come from the e2e harness (Electron window of its own throwaway server, fake provider), not from the owner's app. Device scale is 2x. Sizes: large = 1600x1000, small = 760x480 (the window minimum, window.ts minWidth/minHeight). Names: `<surface>__<size>-<theme>__<variant>[__crop].png`. `__crop` is the element only (header or Coding pane).

## Real vs probe
- **Real:** the window, the Coding pane (Pull requests / Issues buttons), the session header controls, the wrap behaviour, glass on and off, light and dark, both sizes.
- **Probe (injected, with the reason):**
  - The session header carries a linked PR "PR #1234 open, checks failed", `12 pages` and a 76-character title. The fake gh has no PR for the test repo, so the session JSON is rewritten in the browser (page.route) to build the widest header. It is not a real PR.
  - `increase-contrast` and `reduce-transparency`: Emulation.setEmulatedMedia sets the CSS media queries, and the html classes main would set from the OS (`hi-contrast`; `glass-solid` without `vibrant`) are set by hand, because the harness cannot reach the OS accessibility state (main process onA11y). Records: records__*.json lists the html classes per variant.
- The state chip ("Waiting until 17:25") is not in the header row in this build; the `12 pages` chip stands in as the long chip. The branch chip lives in the composer context under the composer, outside the header; it is visible in session-header__s760-dark__glass-off.png.

## Header crops (16): session-header__{s760,large}-{dark,light}__{glass-on,glass-off,increase-contrast,reduce-transparency}__crop.png
At 760x480 and large: title (ellipsis when too long), session switcher, pages chip, PR chip with eye, machine label and Open in VS Code on line two, Diff / Terminal / Files / Pull request / + / terminal / info together on one right-aligned line. No overlap, nothing cut without an ellipsis. Contrast and transparency variants look the same as glass-on in the header (no header rule differs).

## Full windows (2)
- session-header__s760-dark__glass-off.png (760x480, rail narrow, branch chip visible)
- session-header__large-dark__glass-on.png (large; also shows the details panel, see follow-ups)

## Coding pane (7 crops)
coding-pane__s760-dark__{glass-on,glass-off,increase-contrast,reduce-transparency}__crop.png, coding-pane__s760-light__glass-on__crop.png, coding-pane__large-dark__glass-on__crop.png, coding-pane__large-light__glass-off__crop.png: the "Pull requests" and "Issues" buttons at the top right of the pane.

## Records
records__<size>-<theme>.json: geometry of the header row, html classes per variant, computed flex-wrap / flex / row-gap of `.ct-head > .ct-row:first-child` and `.ct-actions`, and the matching rules in cascade order.

## Follow-ups seen (not GP-5)
- The transcript timestamp drawn over the "Config dir" line in the small shot predates GP-5.
- Details panel, "Pull requests" section (large-dark full shot): with a long PR label "PR #1234 open, checks failed" the third line overlaps the "Link a pull request address" field. Seen only with the probe data; not the header, not GP-5's scope.
- Contact sheets: no image tool for montage was available (no PIL); the crops above are the review set.
