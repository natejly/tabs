# P58 SnapShots (full pass)

No earlier PR existed for feat/parity-p58; the whole package was built on it.

## Rows built
- desktop-shell-36: global shortcut (off by default) captures the frontmost window of another app (CGWindowList via the new `boathouse-snap` helper, `screencapture -l`), fits it to 2560x1600, attaches it to the open chat's draft (else the main Bot's), brings Tabs forward. Presses during a capture are queued (3 max) and drained. App name, title and icon are sent with it. Windows and Linux: not built (macOS only, DECISIONS lists only macOS for the helper; see below).
- desktop-shell-37: "Include app text" (default off) attaches the window's Accessibility text (10,000 nodes / 32,000 characters) as a text file in the draft; apps that expose nothing, or a missing Accessibility grant, attach the image only with a toast.
- desktop-shell-38: settings: enable, shortcut (chord, recorded with the shared ShortcutField, availability checked by globalShortcut), sound (off / soft pop / camera shutter), screen flash, fly-into-composer animation, permissions row with "Try it now". Defaults: enabled false, CommandOrControl+Alt+Shift+S, includeText false, sound pop, flash true, animation true. Stored in local settings.json (device-local, like the quick-entry shortcut).
- desktop-shell-40: permission helper: a floating window docked under the System Settings window (follows it, polls every 0.7 s) with a draggable app icon ("Drag Tabs into the list above") and "Show in Finder"; closes when Screen Recording, Accessibility or Full Disk Access is granted. Opens from `openPrivacyPane` (now also 'screen' and 'accessibility') and from a SnapShot attempt without the grant.

## Left out
- desktop-shell-38 (modifier-pair shortcut such as both Shift keys): reason 2, Electron 45 `globalShortcut` accepts only a key with modifiers, no modifier-only accelerator; workaround tried: key chord only. A native flagsChanged monitor would need Input Monitoring, which cannot be checked here.
- desktop-shell-36 on Windows / Linux: reason 3, no such machine to build or verify against; the helper and screencapture path are macOS only and the setting says so (SnapShots return "work on macOS").

## Settings added
shortcuts.snapshot (off), -key, -text (off), -sound (pop), -flash (on), -animation (on), -perms. Rows appear under Keybindings; the sub-rows show only while SnapShots is on.

## QA later
Real shortcut press with Screen Recording granted; a Retina window comes out under 2560x1600; text file for Finder/Safari/Notes; Accessibility prompt path; helper docks under System Settings and the drag icon starts a file drag (the drag trigger is a will-navigate on tabs-helper://drag, unverified); sound/flash/animation; reduced motion; two quick presses; shortcut conflict message; packaged build contains Resources/bin/boathouse-snap (package.mjs list).
