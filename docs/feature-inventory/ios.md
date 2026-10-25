# iOS feature inventory (QA 2026-10-25)

Verified on iPhone 17 simulator (iOS 27.0): `swift test` in `ios/BoathouseKit` (152 pass), `xcodebuild test -scheme Boathouse` (8 UI tests pass after fixes). Device-only items are ⚠️.

| Status | PR | Feature | How verified |
|---|---|---|---|
| ✅ | #5 | SwiftUI iPhone app builds, server phone endpoints | xcodebuild build; PhoneTests, EndpointTests |
| ✅ | #110 | `Notification.Name.boathouseTalk` build fix | xcodebuild build |
| ✅ | #113 | Boathouse app icon | asset catalog builds; ⚠️ not eyeballed |
| ✅ | #115/#116 | Desktop-parity theme, icons, avatars, home sections | ParityTests, VisibilityTests, build |
| ✅ | #117 | Pairing: saved servers, forget, QR input parsing, never-trapped sheet | PairingInputTests, DeepLinkTests; ⚠️ real QR camera needs device |
| ✅ | #119 | Attachment thumbs and file chips | AttachmentKindTests; fixture in Fixtures.swift |
| ✅ | #132/#155/#163/#170/#175 | Voice: call sheet, TalkMachine, streamed speech, early answer, barge-in | TalkTests, SpeechStreamTests, EarlyBargeTests, testVoiceOverlay; ⚠️ live mic/TTS needs device |
| ✅ | #139 | Plus menu, New bot / New chat / New crew | CrewCreateTests, SendPromptBodyTests |
| ✅ | #148/#170 | Crew rows, crew header | testCrewHeader |
| ✅ | #150/#177 | Chat answers on cards, opens at newest, crew speaker avatars | testChatOpensAtBottom, testLongHistoryOpensAtLatest, testCrewSpeakerAvatars, ChatCardsTests, SpeakerRunsTests |
| ✅ | #153 | Long-press bot row menu (delete/archive/merge) | build; server side botid/hardening/inbox tests pass; ⚠️ gesture not UI-tested |
| ✅ | #160 | Hidden (N) section, Unhide | VisibilityTests |
| ✅ | #176 | Terminals panel | testTerminalPanel |
| ✅ | #177/#188 | Typing dots only while streaming, shimmer status otherwise | SpeakerRunsTests, testTypingIndicator (updated) |
| ✅ | #191 | Worker session cards in BotEditorView | build; WidgetCardsTests; ⚠️ no UI test |
| ✅ | #192-era (e0fabc8d) | Context tab (ContextView) | build (fixed missing pbxproj entry) |
| ✅ | #171 | Mic permission keys and scheme | UI tests launch; Info.plist |
| ⚠️ | #5 | Install on device, Tailscale, push | needs physical iPhone |
