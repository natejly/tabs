## P127 Theme mode and theme set (row settings-misc-10)

Built:
- Restored the cut themes: cream, solarized light/dark, nord, rose-pine, catppuccin latte/mocha, high-contrast.
- Added T3's five themes (T3 Chat, Grove, Ocean, Ember, Iris), each in a light and a dark variant. Colours converted from T3's palettes and nudged to pass the 4.5:1 tests.
- System / Light / Dark mode with a separate theme per mode. `theme: 'system'` follows the OS into `themeLight` or `themeDark`.
- Appearance page: Mode switch plus Light theme and Dark theme dropdowns.
- Theme picker chord Mod+Alt+A (opens the palette at "Theme: ") and mode-cycle chord Mod+Alt+Shift+A, both in appChords.ts and rebindable. Palette rows for every theme and each mode.
- iOS ThemeTokens.swift and extension themes.js regenerated. T3 MIT notice added.

Left out: none.

Settings added: `themeLight` (default `light`), `themeDark` (default `dark`), server-validated by base.

QA: each theme in light, dark and System; chords with a web tab focused; iOS picker (no per-mode pair there, Swift not compiled); new themes use the base frame colour and no Stage tint.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
