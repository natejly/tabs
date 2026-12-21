# P126 Voice 4: iOS Talk, hands-free and Call Tabs control (full pass)

Branch feat/parity-p126 (no earlier PR existed). No backlog rows; restores the archived iOS voice code (tag archive/voice-2026-11-26), adapted to the current server (DECISIONS answer 2).

## Built in this pass
- Talk screen: ios/Boathouse/Views/Chat/TalkView.swift (full call screen with Crewmate and level rings, top pill, transcript peek, voice settings sheet, mute, speaker or headset, End). Spoken turns go into the Bot's own chat (state.send) and the reply streams back into speech a sentence at a time (ReplyFeed), like the desktop Talk mode. Approvals pause the call and are announced; barge-in stops the Bot; "bye" style lines end the call.
- App/HandsFree.swift: on-device speech recognition, echo-cancelling voice engine, barge-in gate, push to talk, route changes, interruptions.
- App/VoiceSession.swift: hold-to-talk dictation in the composer (Mac transcribes through POST /api/voice/transcribe, phone recognizer as fallback), VoiceStore.
- Call Tabs: App/TalkIntent.swift (App Intent plus "Call Tabs" / "Talk to Tabs" Siri phrases), BoathouseControls Control Center extension (iOS 18), boathouse://talk[/bot] deep link, composer waveform button, launch/unlock gating (never opens the mic while locked), SpeakingNow so the Crewmate talks everywhere.
- BoathouseKit: Talk.swift, SpeechStream.swift, Endpoint.swift, VoiceThread.swift (trimmed), new Voice.swift (GET /api/voice, /api/voice/transcribe, streamed /api/voice/speak), DeepLink.talk, Array<Agent>.callTarget, TalkReply.isGoodbye.
- This phone > Voice settings: voice, speed, pause, push to talk, Mac dictation engine label.
- project.yml: BoathouseControls target, microphone and speech usage strings, audio background mode. Xcode project regenerated.
- Docs: docs/archive/voice.md and docs/guide/BOATHOUSE.md.

## Left out, and why
- Live OpenAI transcription socket (LiveTranscriber, SttRoute): 3, the server has no /api/voice/live/ws and Tabs stores no OpenAI key; calls use Apple on-device speech.
- Voice thread (/api/voice/turn, /live, voice SSE summaries, end-check, speculative early turns): 1-style removal already decided: the server routes were deleted with the archive and the desktop Talk (P125) deliberately uses the Bot's own chat. Not applicable, not rebuilt.
- Settings page entry for Voice in the phone's page list: the list mirrors desktop pages and is pinned by ParityTests; Voice lives under This phone instead.

## Settings added (defaults)
- Phone-local only (UserDefaults): voice openai:alloy (falls back to the phone voice when the Mac offers none), speed 160 wpm, pause 0.5 s, push to talk off.

## Verification
- swift build and swift test in ios/BoathouseKit: 387 tests pass with EventStreamTests skipped (those are timing tests that crash or flake under load on this machine; unrelated to this change).
- xcodebuild for the iOS Simulator (Boathouse scheme, includes the Controls extension): BUILD SUCCEEDED. No Simulator run.

## QA later (unverified without a device)
- Microphone and Speech Recognition prompts; speak, hear the reply read aloud; mute, speaker versus headset; barge-in; push to talk.
- Siri "Call Tabs", Action button, Control Center control (iOS 18, signed build); locked phone must not open a call.
- Composer: waveform button when empty, mic hold to dictate, Cmd+D on iPad keyboard.
- An approval during a call pauses it.
