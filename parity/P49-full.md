## P49 rest: tab strip drag behaviour and close animation

First pass (#1581) built closing mode, FLIP slide for open/close/reorder, press-select. This pass builds the rows it left out.

### Built in this pass
- chrome-visual-042 (drag thresholds): nothing moves until the pointer is 10 px from where the tab was picked up; the drop slot is re-read after every 16 px of horizontal travel; a tab let go more than 15 px above or below the strip detaches into its own window (existing pop-out, `Open in new window`). A drop within the 10 px threshold is a no-op.
- chrome-behavior-044 (drag reorder): live displacement while dragging, neighbours slide aside by the dragged tab's width (CSS transition on `--dur-snap`/`--ease-out`), the drop line is hidden while it shows; pinned tabs only reorder among pinned (and unpinned among unpinned); detach into a new window on vertical drag-out (web and coding tabs, same set as the menu item). After the drop the slide starts from where the tabs sat.
- chrome-visual-044 (close animation, missing part): the closed tab fades and shrinks where it stood (ghost clone, WAAPI) while neighbours slide in. Skipped for keyboard-driven closes and reduced motion.

Files: `renderer/src/lib/stripMotion.ts`, `components/BrowserStrip.tsx`, `components/browserstrip.css`, test `src/test/stripMotion.test.ts` (dragStarted, shouldDetach, dropSlot, shiftSigns).

### Left out
None. The detach window opens at its saved bounds, not under the pointer: `popOut` takes no position, and the existing pop-out path was reused rather than extended. Native HTML5 drag was kept (the tab is also a drop source for Bots, the chat and the rail), so the dragged tab itself is the browser's drag image rather than a tab that follows the pointer inside the strip.

### Settings
None added.

### QA later
Drag a tab 5 px (nothing happens) then 15 px (neighbours slide aside); drag across several tabs; drag a pinned tab past unpinned ones; drop and watch the slide; drag a web tab 40 px below or above the strip and release (new window opens, tab leaves the strip); drag onto a Bot (hand-off still works); Esc during a drag; close with x/middle-click (ghost fade, widths still held); reduced motion; split groups and user groups (live displacement is off while a split is on show); Liquid Glass on/off. Esc during a drag may detach if released outside the strip, unverified.

Typecheck: desktop shows only the ModelSelect.tsx error already in baseline.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
