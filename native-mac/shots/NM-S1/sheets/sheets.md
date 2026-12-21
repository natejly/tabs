# NM-S1 contact sheets (round 5, 2026-12-21)

Every sheet is a 2x2 grid of four shots, each cell labelled `<folder>/<file>`. Made with `scratchpad/nms1-sheets.mjs` (the Playwright Chromium already on the machine, shots embedded as data URIs, nothing downloaded). Sheets at 1600x1000 show each shot at 1:1 CSS pixels (3272 px wide); 760x480 sheets show each shot at its native 1520x960. Every sheet was opened and read by the round 5 fixer. Marks: "ok", or the problem and its owner (Decided 3 of `reviews/NM-S1-main5.md`; none of them is caused by NM-S1, all appear in the before shots too).

Fixed in round 5: the solid theme's 76 px icon rail showed the sidebar pressure notice with its full text (223 px of content in a 76 px box). It is now a warning pill (`hostpressure.css`). The old shots `after/{palette,confirm-delete-bot,toast}__solid-dark` and `after-solid-secondary/confirm-delete-bot__solid-dark` showed the clipped "ine overloaded" notice; all six solid shots of those three surfaces were retaken (`after/` and `after-solid-secondary/`) on the fixed build, no notice visible at that moment.

## after (1600x1000)

| Sheet | Cells | Mark |
|---|---|---|
| after-01 | browser glass-dark, glass-light, solid-dark, solid-light | ok |
| after-02 | chat-main glass-dark, glass-light, solid-dark, solid-light | ok |
| after-03 | coding-diff glass-dark, glass-light, solid-dark, solid-light | ok |
| after-04 | coding-session glass-dark, glass-light, solid-dark, solid-light | ok (the session header is cramped in the middle pane next to the Stage: NM-J1) |
| after-05 | composer glass-dark, glass-light, solid-dark, solid-light | ok |
| after-06 | confirm-delete-bot glass-dark, glass-light, solid-dark, solid-light | ok (solid pair retaken) |
| after-07 | palette glass-dark, glass-light, solid-dark, solid-light | ok (solid pair retaken) |
| after-08 | settings-general glass-dark, glass-light, solid-dark, solid-light | ok |
| after-09 | settings-labs-banner glass-dark, glass-light, solid-dark, solid-light | ok |
| after-10 | stage-details glass-dark, glass-light, solid-dark, solid-light | ok |
| after-11 | toast glass-dark, glass-light, solid-dark, solid-light | ok (solid pair retaken) |

## after-min (760x480)

| Sheet | Cells | Mark |
|---|---|---|
| after-min-01 | chat-main x4 | the glass list is cut under the search field and the approval card's edge ends at the composer: NM-G1 and NM-H3 (same in `before-min/chat-main__glass-light.png`); solid ok |
| after-min-02 | coding-session x4 | glass: "Juniper" row under Library (NM-G1) and the header in three rows with the chevron alone (NM-J1); solid ok |
| after-min-03 | settings-general x4 | ok (sheet starts below the traffic lights) |
| after-min-04 | settings-labs-banner x4 | ok |
| after-min-05 | stage-details x4 | glass: list clipped (NM-G1); right panel text cut where the chat overlaps it (NM-G2); the Atlas peek card cut at the right edge with a dashed box under it (NM-E) |

## after-min-pressure (760x480, pressure notice forced; `capture.mjs --force-pressure`)

| Sheet | Cells | Mark |
|---|---|---|
| after-min-pressure-01 | chat-main glass-dark, glass-light, solid-dark, solid-light | ok: notice inside the sidebar (boxes below); the "Needs you" row above it is cut under Search: NM-G1 |
| after-min-pressure-02 | coding-session glass-dark, glass-light, solid-dark, solid-light | ok (same NM-G1 and NM-E notes) |
| after-min-pressure-ic-01 | chat-main and coding-session, Increase Contrast, glass-light | ok |

Boxes from `getBoundingClientRect` (manifest `boxes` in `after-min-pressure*/manifest.jsonl`; window 760x480). x and right are CSS px:

| Run | notice x..right | notice scrollW / clientW | card x..right | sidebar x..right |
|---|---|---|---|---|
| glass light/dark, chat-main and coding-session (4 runs) | 0..264 | 264 / 264 | 8..256 | 0..264 |
| solid light/dark, chat-main and coding-session (4 runs) | 0..76 | 76 / 76 | 8..68 (card scrollW 59 = clientW 59) | 0..76 |
| Increase Contrast glass-light, chat-main and coding-session (2 runs) | 0..264 | 264 / 264 | 8..256 | 0..264 |

In all ten runs the notice lies inside the sidebar on both sides and nothing inside it overflows. Before the fix the solid runs had notice scrollW 223 against clientW 76.

## after-increase-contrast (1600x1000)

| Sheet | Cells | Mark |
|---|---|---|
| after-increase-contrast-01 | chat-main x4 | ok |
| after-increase-contrast-02 | coding-session x4 | ok (session header cramped in the middle pane: NM-J1) |
| after-increase-contrast-03 | settings-general x4 | ok |
| after-increase-contrast-04 | settings-labs-banner x4 | ok |

## after-reduce-transparency (1600x1000)

| Sheet | Cells | Mark |
|---|---|---|
| after-reduce-transparency-01 | chat-main x4 | ok |
| after-reduce-transparency-02 | coding-session x4 | ok (NM-J1 note as above) |
| after-reduce-transparency-03 | settings-general x4 | ok |
| after-reduce-transparency-04 | settings-labs-banner x4 | ok |

## after-solid-secondary

| Sheet | Cells | Mark |
|---|---|---|
| after-solid-secondary-01 | confirm-delete-bot solid-dark, solid-light; palette solid-dark, solid-light | ok (retaken) |
| after-solid-secondary-02 | toast solid-dark, solid-light | ok (retaken) |
