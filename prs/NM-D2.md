# NM-D2: quick entry panel, Dock and icon, notification actions (NM-022, NM-023, NM-024)

Stacked on NM-S2 (which carries NM-S1); merge after them.

## What changed and why
- NM-022: the quick-entry window is one rounded vibrancy NSPanel (`type: 'panel'`, no `app.focus({steal})`, visible over full-screen Spaces without changing the process type) in both Liquid Glass modes. Styles moved to `quick.css`: no inner card, border, blur or focus ring, 22/26 field, `--label-2` placeholder, 28 pt Bot icon chip.
- NM-023: `build/Tabs.icon` compiled to `Assets.car` by `afterPack.mjs` (actool) with `CFBundleIconName`; Dock menu (New Chat, Stop All Agents or Resume, Settings…); menu-bar item is opt in (Settings > General, default off), 'Quit Tabs', no count in the title; an unhandled file drop no longer navigates away; a file dropped on the Dock icon or Open With attaches to the front chat.
- NM-024: approval banners carry Approve and Deny (same endpoint and hash check as the card; a cut card cannot be approved from a banner), banners group per Bot, only approvals bounce critical.

Findings: NM-022, NM-023, NM-024. Spec: native-mac/NATIVE-MAC.md "NM-D2 Round 1".

## Tests
- New: `quick-entry.test.ts`, `notify.test.ts`, `appIcon.test.ts` (14 tests). Without the fix, 5 fail and `notify.test.ts` fails to load.
- Typecheck: desktop, protocol, server pass. Guards, uiReference, S1 and S2 sweeps: pass.

## Behaviour the owner will notice
- The quick-entry panel looks like Spotlight and no longer raises Tabs over the app you were in.
- The menu-bar status item is gone until switched on in Settings > General.
- The Dock icon has a menu.
- Banners for approvals have Approve and Deny buttons (macOS shows them under the Alerts style or when expanded; signed app only).

## Packaged-untested
- The grey icon plate: the `.icon` compiles to `Assets.car` here, but no packaged build was run.
- Live banners and the typing-in-panel check need a signed or packaged run.

## Screenshots
Not taken this round (machine at memory pressure level 2). Due next round: `quick-entry` glass-light, glass-dark, solid-light, solid-dark; `chat-main` after a file drop.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
