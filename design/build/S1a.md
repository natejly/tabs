# S1a: T3-style Settings shell

## What changed
- Settings is a modal over the app (Dialog, dimmed scrim, solid panel, no blur). Deep link `navigate('settings:<page>#<row id>')` scrolls, focuses and pulses the row (inset ring, 650 ms, twice; outline under reduced motion). Esc inside a field stays with the field.
- Nav column and header use `var(--material-chrome, var(--bg))`.
- T3 grouped nav over existing pages (`SETTINGS_GROUPS` in lib/nav.ts): Preferences (General, Shortcuts), Agents (Models, Safety), Connections (Serving, Connections), More (Advanced), Dev mode (3 pages). Headings for Agents, Connections, Dev mode; Preferences and More are screen-reader only, as in T3.
- Breadcrumb header with Restore defaults (confirm) and close. Search moved to the nav top; focus with Cmd/Ctrl+F or `/`; up to 12 hits.
- Per-row reset (undo icon) and Restore defaults, both from `defaultsDiff` / `resetPatch` (protocol settings-registry.ts). Not resettable: `autonomy`, `autonomyOverride` (paired switch presets). Restore skips the Safety page; a Safety row has its own reset.
- New tokens `--set-*`: nav 240, content 896, header 48, section 16/600, row 14/500, select 160/224, slider 208, pulse 650 ms.
- Autosave already existed (optimistic patch); unchanged.
- No new settings, no new defaults.

## Files
packages/protocol/src/settings-registry.ts, settingsDefaults.test.ts; packages/desktop/src/renderer/src: pages/Settings.tsx, SettingsSearch.tsx, settingRow.tsx, lib/nav.ts, lib/settingsFocus.ts, context.tsx, App.tsx, styles.css, ui/Dialog.tsx, ui/hooks.ts; src/test/design-tokens.test.ts; docs/ui-rules.md.

## Screenshots
/Users/natejly/Desktop/personal-agent/audit-1219/design/build/S1a/ (large-light and large-dark: general-reset, search, pulse, restore-confirm, models).

## QA later
- Tab order and focus in the modal, Esc with menus/dialogs/fields open, narrow window (<760px select fallback).
- e2e specs that click the Settings tile and read `.settings-page` still find it; specs that expected Settings to replace the chat view are unverified (e2e paused).
- Reset on nested keys (budget.ntfy, approvalModes.*); Restore defaults list copy.
- Typecheck: only the baseline ModelSelect.tsx error. Desktop tests: same failures as baseline.
- Opening Settings from a pinned site now shows the chat behind the modal.

Merged during the owner's QA skip (2026-12-19); QA pending before install.
