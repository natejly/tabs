## What changed
Settings gets T3's page split (S1b), on top of S1a's shell and G1a's Liquid Glass option. Pages and moved rows only; parity packages add the new T3 settings later.
- **Appearance** (new): Theme (Light / Dark / Midnight / new **System**, follows the OS through nativeTheme), Liquid Glass, Glass opacity, Panel side, Show Bot names, Accent, Font, Text size. Moved from General.
- **Chat** (new): Show tool calls in Bot chats, Show tool calls in coding sessions.
- **Keybindings**: the old Shortcuts page, relabelled. The page id stays `shortcuts`; `keybindings` is an alias. P18 builds the editor.
- **About** (new): app version (new `desktop:appVersion` IPC) and Open source licenses (THIRD_PARTY_NOTICES.md, bundled, one disclosure per section). No manual update check: the app only checks by itself at launch.
- **Labs** (new): Dev mode switch (copy unchanged) and Allow unsigned plugins (moved from Engines & Macs, shown in Dev mode only), with a first-visit warning (dismissed once per device, localStorage).
- Nav order follows T3: General, Appearance, Chat, Keybindings | Models, Safety | Serving, Connections | Advanced, Labs, About | Dev mode pages.

## Settings added and defaults
- `theme` now accepts `system` (server enum and validation; default stays `dark`). Registry: `about.version`, `about.licenses` (147 rows). Registry rows retargeted: appearance.* -> appearance, tool-call rows -> chat, general.dev-mode and apps.unsigned -> labs.
- Old phone clients that PUT `theme: system` are no longer coerced. iOS keeps its page list: the four new pages are desktop-only (nav.test filters them).

## Files
packages/protocol (themes, index, settings-registry, settingsNames), packages/server/src/settings.ts, packages/desktop: pages/Settings.tsx, SettingsAbout.tsx, SettingsLabs.tsx, SettingsEngines.tsx, SettingsShortcuts.tsx, lib/nav.ts, lib/palette.ts, lib/appearance.ts, lib/notices.ts, context.tsx, main/ipc.ts, preload, styles.css, e2e/settingsNav.ts; tests settingsFreeze, nav, settings-registry, server settings, new notices.test.ts; docs/guide/BOATHOUSE.md.

## Screenshots
/Users/natejly/Desktop/personal-agent/audit-1219/design/build/S1b/{large-light,large-dark}/{appearance,chat,keybindings,labs,about}.png

## Checks
Typecheck protocol/server/desktop: no errors beyond the baseline. Unit tests for touched areas pass except failures already on origin/build (settingsPages, settingsRegistry "exactly once"/labels, design-tokens).

## QA later
- System theme: flip macOS appearance live; Electron chrome, popups and the repaint follow. Phone with theme `system`.
- Old e2e specs that open General for Theme, tool-call or Dev mode rows now need Appearance, Chat or Labs (enableDevMode helper updated).
- Labs warning shows once per device; Unsigned plugins row only in Dev mode.
- About licenses render; version in a packaged build. Deep links `settings:appearance#...`, search results land on the new pages.
- Shot harness shows only the page screenshots (no native vibrancy).

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
