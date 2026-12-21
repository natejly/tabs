# BG-DL: other desktop unit tests

Branch fix/bg-desktop-logic. Spec: audit-1219/qa/fix-BG-DL.md (Round 1).

## What changed and why

Makes the 22 BG-DL desktop unit tests pass, except three owned by other open packages (QF-E2: pluginModules x2; NM-S1/NM-D1: popOut downloadFile).

- Stale tests updated to the decisions: codeTimeline sample note, cheat-sheet row count, the 15 T3 Settings pages (DECISIONS.md S1), the settings-registry scanner (`setting:` key form), the import resolver (`.js` to `.ts`, `?raw`).
- Product: SpokenToolHost no longer holds a second event stream; it hears the window's global stream through a new generic bus event `entry`. The five Diff toggles in coding settings carry their registry ids as `setting` keys. The Cursor and Grok environment sections are registered in the settings registry (+2 rows; registry count tests updated).

## Finding ids

877, 2063, 2185, 2221, 1777, 307, 1319, 2213 (already fixed by build), plus ten that the WIP snapshot fixed.

## Tests

New: src/test/spokenToolHost.test.ts. The product fixes fail without the change (settingsRegistry marked-once and spokenToolHost no-stream tests fail with the four product files taken from the parent). Desktop and protocol typecheck clean; `pnpm test:scoped --no-e2e` leaves only the three owned-elsewhere tests red.

## Behaviour the owner will notice

A Bot's "read that out loud" still plays, with one fewer permanent connection per window. Settings search now finds the Cursor and Grok environment sections.

## Screenshots

None (no visual change).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
