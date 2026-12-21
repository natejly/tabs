## G1b: Liquid Glass sidebar, Bot list and search

**What changed** (only while Liquid Glass is on; off is untouched)
- Sidebar widens to the glass sidebar width (304 / 264 px), runs edge to edge (starts at the window top), uses `--material-sidebar`, no divider; `.main` is flat against it with a 1 px seam shadow.
- Bot, crew, pinned-site, Hidden and Bench entries render as Messages-style rows (38 px circular avatar, bold name, 2-line secondary preview, time on the right, inset hairline separators hidden on the selected row and the row above it). Selected row is a rounded rectangle filled with `--glass-accent` and `--glass-on-accent` text. Library and Settings become two plain 44 px rows.
- Glass capsule search (`.g-capsule`) filters rows by name; Esc clears and blurs, Down moves into the first row. Round glass "New Bot" button (`.g-round.lg`) at the top right opens the Bot editor.
- The old Search tile is hidden under glass (the capsule replaces it; Cmd+K palette unchanged).
- New `lib/railTime.ts` (`h:mm AM/PM`, Yesterday, weekday, M/D/YY) with `test/railTime.test.ts`.
- Preview line is the Bot's role, or its status words while running (no per-thread last message yet).

**Settings added**: none (uses G1a's `liquidGlass` true, `glassOpacity` 80).

**Files**: `renderer/src/components/Sidebar.tsx` (Tile gains optional `row`), `renderer/src/liquid-sidebar.css`, `renderer/src/lib/railTime.ts`, `src/test/railTime.test.ts`.

**Screenshots**: `/Users/natejly/Desktop/personal-agent/audit-1219/design/build/G1b/` (sidebar-dark, -light, -midnight, -dark-off, -search). The light and midnight shots only flip `data-theme`, so text colours there are not the real themes' (harness limit); dark and dark-off are accurate. Off matches today's rail.

**Typecheck**: desktop has only the baseline `ModelSelect.tsx(45,27)` error.

**QA later**: real light/midnight themes in the sidebar; native vibrancy show-through and tint contrast; sidebar toggle and New Bot button clickable over the window row (rail is z-index 7 per spec); drag and drop reorder, context menus, arrow-key and Alt+Arrow nav on rows; approval count and unread dot placement; running-status preview; crew/site/Hidden/Bench rows; search filter and Esc; 264 px width below 1100 px; separators on the last row of each group; sidebar hide animation.
