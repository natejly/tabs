# Voice and meetings feature inventory (QA 2026-10-25)

| Status | PR | Feature | How verified |
|---|---|---|---|
| ✅ | #157 | Voice call persists across chat switch, blur, palette Escape; only owner ends it (dock entry was removed by #172) | e2e/pr/qa1025-voice.spec.ts (new) |
| ✅ | #157 | Window hide no longer hangs up, backgroundThrottling off | source review (window.ts, TalkProvider.tsx); real tray-hide is Electron-main only |
| ✅ | #99, #102, #131 | Hands-free voice panel in chat, plugin host, no always-on label | e2e/pr/wt-voicepanel, wt-voiceplugin, wt-voicewidget |
| ✅ | voice | Hands-free toggle and push-to-talk with mocked audio | e2e/voice.spec.ts |
| ✅ | #95, #107, #109, #112 | One reply, interruptible, calendar handback, immediate handoff acks | e2e/pr/wt-voicemode, wt-voicehandback(2); src/test/voiceHandback.test.ts |
| ✅ | #168, #173 | Voice CLI commands / handoffs | server voice tests (live.test.ts, voice.test.ts) |
| ✅ | #172 | Voice dock entry removed (call lives in chat voice panel; end via mic) | qa1025-voice.spec.ts |
| ✅ | #174, #179, #180 | Transcribe model choice, echo cancellation, on-device toggle (server side) | plugins/voice/whisper.test.ts, speech.test.ts, voiceRoute.test.ts |
| ⚠️ | #179, #180 | Real AEC and Apple on-device speech | needs mic hardware / Apple Intelligence |
| ✅ | #6 | Overlay latency: warm whisper, SSE, local classifier regex fallback | server overlayLatency.test.ts |
| ✅ | #6 | Decisions veto / heartbeat gate | server decisions.test.ts |
| ✅ | #60, #61, #103 | Meetings plugin: notes saved in app, assist, on/off with plugin | meetings.test.ts, plugins/meetings tests, e2e/pr/wt-meetings*, desktop meetings*.test.ts |
| ✅ | #105 | Notch pill for voice and meetings | src/test/notch.test.ts |
| ✅ | overlay | Meeting overlay (hide-from-share main-process logic) | src/test/overlay*.test.ts, e2e/pr/wt-voverlay |
| ⚠️ | overlay | Real screen-share hiding, system audio capture | needs Electron/macOS permissions |
| ⚠️ | #132, #155, #163, #170, #175 | iOS voice | device-only |
| ✅ | #141 | Fn-hold dictation fills the composer (not sent); mocked transcript | e2e/voice.spec.ts (updated) |

Stale specs fixed (UI changed intentionally, no product regression): wt-voicepanel (default 190 wpm), wt-voicemode and wt-voverlay (Hands-free switch removed, t313), wt-voiceplugin and wt-meetingsplugin (More is now a palette), wt-voicehandback2 (Context heading removed in #157), voice.spec (Fn dictation, boat removed).
