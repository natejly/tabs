# P65 full pass: Simulator/phone panel and agent device tools (remote-devices-41, remote-devices-42)

First pass was PR #1584 (merged). This pass: branch feat/parity-p65-rest.

## Built in this pass
- Settings > Devices (plugin devicepanel): "Use devices" (default off, gates every panel route and the agent tools), "Agents can use devices" (default off), "Let a paired phone use devices" (default off), "Float a device a Bot opens" (default on).
- Panel toolbar: Home, Lock, Rotate left/right (drives Simulator.app's Device menu; needs Accessibility permission), 3D view (tilt), accessibility overlay (idb describe-all frames), Tools, Float over chat / Dock in the Stage, Power off. Screen refresh is now back-to-back screenshots (about 120 to 400 ms) instead of one a second.
- Tools drawer: dark mode, increase contrast, VoiceOver, text size (12 sizes), mock location (select of cities, Clear), app permissions (grant, revoke, ask again; app picked from installed apps), test push notification. All through one validated route `POST /api/devicepanel/sims/:id/tool` that builds fixed simctl lines.
- Floating device: overlay panel, draggable, shown when the owner presses Float or a Bot calls device_open (setting). Hide keeps it running.
- "+" menu (right-click the new-tab button): Device entry when the plugin is on.
- Agent tools added: device_swipe, device_home, device_inspect (accessibility elements as fractions); device_close now removes the device from the panel and only shuts down with shutdown=true (as T3). All device_* tools are hidden unless both settings are on.
- iOS: device button above the composer (appears when a simulator is open and the Mac allows the phone), full-screen view with picture, tap, drag, Home. Server routes `/api/devicepanel/phone/*`, Kit API `Devices.swift`.
- Tests: sim.test.ts (Tools drawer command lines and input guard, accessibility parsing).

## Left out
- Android Emulator, physical Android, Back/Recents, fold/unfold, Android orientation/network toggles: reason 1, DECISIONS.md item 8 (Android out of scope).
- Network toggle for iOS: reason 2, simctl has no network-conditioning command (the Network Link Conditioner is a System Settings pane with no CLI).
- H.264 video stream: reason 2, simctl io cannot stream frames to stdout; back-to-back screenshots used instead (comment in DeviceTab.tsx).
- agent-device CLI (Callstack npm package): reason 3, a separate third-party package not in this repo; the same actions are the device_* tools (tap, swipe, type, home, inspect, screenshot).
- Remote device sources (SSH, Simlock): owned by P121.

## QA later (live; needs Xcode, ideally `brew install idb-companion`)
Turn on Use devices; open the panel; Tools drawer each row; rotate (grant Accessibility); accessibility overlay; 3D; Float and Dock; enable Agents can use devices and have a Bot open, inspect, tap (approval cards, float appears); phone button after enabling the phone setting; panel look in light, dark, glass. VoiceOver and rotate are unverified on a Mac.

## Checks
Server typecheck 17 errors (same as baseline); desktop 1 (ModelSelect, baseline); BoathouseKit swift build and xcodebuild Boathouse (simulator, no signing) succeed; sim.test.ts 5 pass.
