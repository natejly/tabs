# P127 Theme mode and theme set (full pass)
Branch feat/parity-p127. Row settings-misc-10.

Built: restored cream, solarized light/dark, nord, rose-pine, catppuccin latte/mocha, high-contrast (from b6f7b575e^); added T3's five themes (T3 Chat, Grove, Ocean, Ember, Iris) each as light and dark (colours from T3 themePalettes.ts, converted and nudged to pass the 4.5:1 tests); System/Light/Dark mode switch with a separate theme per mode (settings themeLight default 'light', themeDark default 'dark'; theme 'system' follows the OS into the pair); Settings > Appearance Mode segmented + Light theme / Dark theme dropdowns; theme picker chord Mod+Alt+A (opens the palette at "Theme: ") and mode-cycle chord Mod+Alt+Shift+A (appChords.ts, rebindable); palette rows for every theme and the three modes; iOS ThemeTokens.swift and extension themes.js regenerated; T3 MIT notice added.
Left out: none.
QA: pick each theme in light/dark and System; chords with a focused web tab; iOS picker lists all 20 themes (iOS has no per-mode pair; Swift not compiled here); glass/frame look of the new themes (they use the base FRAME and no STAGE tint).
