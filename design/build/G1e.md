## G1e: Liquid Glass polish (all changes only under html.glass unless noted)
1. **Pill contrast**: new `--glass-control-edge` token (dark/midnight white 40%, light ink 50%, all >= 3:1 vs the page) as a 1px boundary on the composer mode and Queue/New request pills; text uses `--text` (non-state pills).
2. **Plugin composers**: `ComposerShell` adds `g-round` (and `accent` for send) to any `cshell-icon`/`cshell-send` in the lead and trail slots, looking through wrappers like Tip. A lone child stays a lone child.
3. **Focused chat**: `lib/chatFocus.ts` + `data-focused` on `.chat`. The Bot chat is focused by default; a chat tab takes focus on focus or pointer down. Unfocused chats hide their `.g-edge` strips and keep the solid backing. Unit test `chatFocus.test.ts`.
4. **Bot list snippet**: no server change. The client already receives `threads` (Main chat `lastMessage`, `lastActivityAt`); the sidebar fetches each Bot's list once under glass. `mainPreview()` gives a one-line snippet and time, falling back to role and `lastActiveAt`. Running status unchanged. Test `mainPreview.test.ts`.
5. **Legacy panels**: `g-surface` on bar-pop, ctx-pop (2), dock-pop, cc-menu. `thread-menu` has no component any more (CSS only). `g-surface` position is now zero-specificity (`:where`), because it previously forced `position: relative` over fixed/absolute panels (including the Popover's `ui-pop`); the glass-gating test accepts `:where(html.glass`.
6. **Quick entry**: traced. The rebuild existed but the new window was built lazily and the renderer cached the look after reporting the switch. Now the look is cached first, and `setGlass` rebuilds the hidden window immediately and cancels a pending show. Not verifiable without a live Electron macOS toggle.
7. **Settings scrim**: `html.glass .settings-scrim` blur(4px), off for Reduce Transparency, high contrast and unfocused. `design-tokens.test.ts` names it. I also named `web-find` (an existing blur surface that made that test fail on build).
8. wt-g1c: spec moved to `$TMPDIR/g1c-leftovers/`, worktree removed without force.

Also: `BrowserStrip.tsx` declared `state` twice after a parity merge, so the renderer did not bundle; renamed one. Note for QA: origin/build still registers `GET /api/claude-code/sessions/:id/prs` twice (routes.attach.ts and routes.prs.ts), so the server crashes at start. I did not fix it.

Typecheck: only the baseline ModelSelect error. Screenshots: audit-1219/design/build/G1e/ (dark, light, midnight: sidebar+composer, and the open context popover as a glass legacy panel).

QA: light-theme pills, split view blur count, plugin composers (Claude Code), sidebar snippets live updates, each legacy menu, quick entry toggle on/off without restart, Settings scrim.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
