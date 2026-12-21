# P95 User tab groups (second pass: parity-p95-rest)

First pass (#1614) built chip, nine colours, underline, active outline, bubble, tab menu, drag, persistence. Checked in code; still missing and now built:

## Rows built in this pass
- chrome-visual-052 Group spacing: 16 px each side of a group (was 8 px).
- chrome-visual-053 Collapsed group: other tabs shrink to zero width and fade over the motion duration (animated, reduced-motion off), then leave the focus order; gap after a collapsed chip 14 px; underline shrinks with the group; the tab in front stays visible.
- chrome-behavior-050 / chrome-visual-054: "Move group to new window" in the bubble (desktop bridge only; each web member opens in its own window and its tab closes, as the pop-out model is one tab per window); a tab dropped on a group's chip joins the group at its start; a tab dropped past the group's last tab leaves the group.

## Left out
None.

## Settings
None.

## QA later
Collapse and expand animation (active tab inside and outside), 16/14 px gaps, drop on chip, drop past the last member, Move group to new window, reduced motion, light/dark, Liquid Glass. Typecheck: only the existing ModelSelect.tsx(45,27) error.
