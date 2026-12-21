# G1d: Liquid Glass overlays, quick entry, omnibox, toolbars (PR on feat/liquid-glass-overlays)

**What changed** (only with Liquid Glass on; off is untouched, every rule starts with `html.glass`):
- Popover and Menu now carry `g-surface` (Dialog too, with `xl`; the command palette passes `g-surface xl`). Menus: radius 14, items radius 8, accent-filled hover/focus, inset hairline separators. Dialogs and palette radius 20; palette input is a capsule, selected row is accent.
- Bot picker, completion list and selection quote get flat 90% glass with rim (no blur, budget B3). Selects/menus opened inside a dialog drop their blur.
- Toasts: flat 92% fill, keyline plus top highlight, no blur. Tooltips: solid 96% overlay.
- Quick entry: card is a light tint over the native vibrancy window (main side already from G1a); Bot chip is a glass pill.
- Browser: `.web-addr` and `.ab` omnibox are glass capsules with rim; toolbar icon buttons round; tab strip and bar metrics untouched.
- Coding tab head, Stage item head, Library bars, viewer heads: round icon buttons, capsule search fields, floating viewer head as glass bar.

**Settings added**: none (uses G1a's `liquidGlass` default on, `glassOpacity` default 80).

**Files**: `packages/desktop/src/renderer/src/liquid-overlay.css`, `ui/Popover.tsx`, `ui/Dialog.tsx`, `components/Omnibox.tsx`.

**Screenshots**: `/Users/natejly/Desktop/personal-agent/audit-1219/design/build/G1d/` (palette dark/light/midnight/dark-off; menu shots caught a plain page, not an open menu). Light and midnight only flip the theme setting. Page shots show no native vibrancy.

**Tests**: design-tokens glass gating/budget tests pass; the 6 remaining failures in design-tokens/uiRatchet are in the baseline. Desktop typecheck: only the baseline ModelSelect error.

**QA later**: open menus/select/popover in each theme (accent hover contrast), palette, dialog with select inside (one blur), toast look, quick entry window shape and legibility, omnibox focus ring and idle state in a browser tab, Library/Stage/coding toolbars, legacy bar/ctx/dock menus unchanged, reduce transparency.
