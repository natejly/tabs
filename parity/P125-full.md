# P125 Voice 3: Talk mode, spoken replies and wake phrase (full pass)

Branch feat/parity-p125 (no earlier PR existed). The package has no backlog rows; it restores the archived Talk code (tag archive/voice-2026-11-26) per DECISIONS answer 2.

## Built in this pass
- Talk mode (desktop): `/talk` (alias `/call`) and the "Hands-free voice" palette entry start or end a spoken call with a Bot; Esc, End and Mute on a call card (plugins/voice/TalkHost.tsx, lib/talk/call.ts). Your words are sent through the Bot's own chat (api.sendPrompt), the reply streams back and is read aloud a sentence at a time. Restored from the archive: the turn machine, VAD segmenter, adaptive end-of-turn, sentence chunker, speech queue, barge-in, reply adapter, call view, panel store, turn STT. New: a compact call loop and the call card (shared ui Button, `g-panel` glass).
- Push to talk: restored native/ptt (fn / Globe helper), main/ptt.ts controller, fallback global shortcut Control+Option+Space. The helper starts only while a push-to-talk call is open (it asks for Input Monitoring).
- Spoken replies: this Mac's voice (`say` rendered to WAV in main, played through the page so echo cancellation works), browser voice as last resort; server `POST /api/voice/speak` (OpenAI speech, restored speech.ts, rate limited, audited, BOATHOUSE_VOICE_MOCK WAV) and `tts` in `GET /api/voice`.
- Wake phrase: restored native/wake ("Hey Tabby", legacy "Hey Boathouse"), an app bundle with microphone and speech usage strings, built by build-sck.mjs and copied by package.mjs; armed only while the setting is on.
- Main plugin wiring: main/talkPlugin.ts (IPC talk:*), talkInput.ts, sayVoice.ts, preload `desktop.talk`, `DesktopApi.talk` in protocol.
- Settings (Settings > Voice > Talk mode, server registry): talkListen, talkVoice, talkWpm, talkSilenceMs, talkWake, with registry rows voice.talk-*.
- Protocol: prose.ts restored (toSpeakable, takeSpoken, SPOKEN_CODE), speechSpeed, VoiceOverlayState, TALK_* constants.
- docs/guide/BOATHOUSE.md Voice section rewritten for what exists now.

## Left out, and why
- Nothing named in the package's Build line is left out.
- Not restored because the package does not name them and the build moved on: the separate "voice thread" with hand-off summaries and filler lines, the call screen with transcript drawer, the voice_speak and voice_handback Bot tools, live OpenAI transcription and Apple STT (P124 owns Apple STT and Dictate anywhere). Talk goes through the Bot's own chat instead.
- OpenAI speech cannot run today: Tabs stores no OpenAI key (transcription/key.ts returns undefined). The route and client are built and tested with fakes; the Mac voice is what plays. Labelled unverified.

## Settings added (defaults)
- talkListen 'always' [voice.talk-listen], talkVoice '' [voice.talk-voice], talkWpm 160 [voice.talk-wpm], talkSilenceMs 700 [voice.talk-silence], talkWake false [voice.talk-wake].

## Tests
- lib/talk/talk.test.ts (chunker, hold, machine, barge-in, VAD, replies, queue, Mac voice parsing), src/test/ptt.test.ts, ptt/wake orphan tests, protocol prose + speechSpeed, server voice speak route and Talk settings validation, registry counts updated on purpose (302 / 243).
- Swift: `swiftc -typecheck` on native/ptt and native/wake passes.

## QA later
- Real Mac, packaged and dev: `/talk` in a chat; mic permission prompt; speak, see the reply read aloud; Mute; End; Esc; barge-in on speakers and headphones.
- Push to talk: Input Monitoring prompt, hold fn, and the Control+Option+Space fallback; the mic is silent unless held.
- "Hey Tabby": microphone and Speech Recognition prompts for boathouse-wake.app; wake starts a call with the visible Bot; turning the setting off ends the helper (check Activity Monitor).
- Settings > Voice > Talk mode layout, glass on and off, voice list, search ("wake", "wpm").
- build-sck.mjs compiles boathouse-ptt and boathouse-wake.app; package.mjs copies them into Resources/bin and signs them.
- Reply with a code block, a long reply, an approval during a call (the call pauses and says so).
