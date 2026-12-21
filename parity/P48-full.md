# P48 full pass: tab loading, audio, crash and alert indicators (branch feat/parity-p48-rest)

First pass #1556 built the spinner, speaker with mute, crash icon and auto-reload. This pass builds the rest.

## Rows built in this pass
- chrome-visual-031: favicon grows in over 250 ms when a load ends (.bs-ico favicon/tile, reduced motion off).
- chrome-visual-034: alert indicator timing: fade in 200 ms, held 5 s after the alert ends, fade out 1 s (lib/tabLive.ts alertPhase/useAlert, unit-tested); recording dot pulses twice then stays.
- chrome-visual-033 / chrome-behavior-046: recording dot for camera, microphone and screen (main/sitePermsMain.ts sends web:capture on an allowed media or display-media request; WebTab shows it until the page navigates); "Mute site" / "Unmute site" in the web tab menu mutes every open tab on that host.

## Left out
- chrome-visual-032 (discarded-tab ring part only): Tabs has no tab discarding, so a ring would never show; building a discard feature risks losing page state (reason 5, no spike run). The crash icon and attention dot parts are built.
- Note: Electron has no capture-state event for a guest page, so the recording dot reflects an allowed grant, not live use, and clears on navigation (reason 2 workaround). Mute site does not persist across reloads.

## Settings
None.

## QA later
Live Electron: grant camera/mic on a test page (red dot, pulses twice, clears on navigation, holds 5 s); play video then stop (speaker stays 5 s, fades 1 s); right-click tab, Mute site with two tabs on one host; favicon grow after load.
