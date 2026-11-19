# Meetings: Record, Take Notes, Get Enhanced Notes (Granola-style)

Status: design, 2026-10-22. Reference: Granola's flow (rough notes in, transcript behind the scenes, enhanced notes out). Builds on the plugin hooks, the `files` plugin (`swarm/files`), the widgets spec, the voice spec (the `transcriber:openai` provision), the capability-slots spec (`2026-10-22-capability-slots-design.md`, implemented: `transcriber` and `audio-capture` slots) and Google from `swarm/apps`.

Size: medium-large, about 22 files and 2.2-3k lines including tests (server ~700, desktop main ~250, renderer ~800, tests ~600). Three sonnet-sized tasks: server plugin, desktop main + preload (+ protocol types), renderer (recorder, meeting page, rail button, card). Hard part: system audio on macOS, see "Capture".

## Why

The owner sits in calls all day and wants the notes without the typing, and wants the Bot to know what was said so it can answer "what did Sam commit to?" and draft the follow-up. Granola does this well: you type a few bullets, it listens, and afterwards your bullets come back fleshed out.

## Goals

- **A `meetings` plugin.** Start from a button in the rail's quick menu, or from a suggestion banner when Calendar shows a meeting about to start.
- **Capture on the Mac:** the microphone ("Me") and, where the platform allows, the system audio ("Them"). Each is its own track, so labels need no voice analysis.
- **Rough notes** in a plain editor during the meeting, autosaved.
- **Live transcription in chunks** through the `transcriber` slot; `transcriber:openai` (voice plugin) is the only provider today.
- **Enhanced notes after the meeting:** the owner's lines kept verbatim, detail filled in from the transcript, plus Decisions and Action items. Saved as a Bot file (Library, opens beside chat) owned by a chosen Bot, default `main`.
- **The Bot can use it later:** list meetings, read notes, read the transcript, and follow up with the tools it already has (Google email drafts, tasks).
- **Consent and privacy:** a visible recording indicator everywhere in the app, a one-time "tell participants" reminder, audio goes to the transcription API and nowhere else, raw audio is not kept by default.
- **A meeting card** widget in the owning Bot's chat: live / processing / ended, duration, open notes.

## Non-goals

- Joining calls as a bot, recording video or screen, or reading other people's calendars.
- Real speaker diarization. Everyone on the system track is "Them".
- On-device transcription, translation, or non-English tuning (the language is auto-detected by the API).
- Building more than the `sck` provider's declaration and the Swift helper it needs is an owner-gated step (see "Capture" and the owner decision); the other providers are renderer code only.
- Pause/resume, scheduled auto-record, transcript search across meetings, sharing or exporting to other apps.
- Editing the transcript. The owner edits the notes and can re-run the summary.

## Anti-goals

- Recording that starts without the owner's click. The calendar suggestion only offers.
- Recording with no visible indicator, or tracks that keep running after Stop, window close or quit (the macOS orange dot must go).
- Audio on disk by default, in logs, in the audit log, or in the database. Transcript text is in the database only, never in logs.
- The OpenAI key reaching the renderer or the daemon.
- Transcript text steering the Bot. The transcript is other people's speech, so reading it taints the turn like web content.
- The summary silently dropping or rewriting the owner's own lines.

## Design

### Capture (desktop renderer, `lib/meetings/`)

**Verified in this repo (Electron 33.4.11, `node_modules/electron/electron.d.ts`):** `setDisplayMediaRequestHandler` accepts `audio: 'loopback' | 'loopbackWithMute'`, but the doc says system-audio loopback is "currently only supported on Windows". So on macOS with Electron 33, the loopback route that the task assumed (ScreenCaptureKit via `getDisplayMedia`) is **not available**. I could not check newer Electron releases offline; the design therefore probes at runtime instead of sniffing versions, and the Electron upgrade is an owner decision.

Capture is the **`audio-capture` slot** (client side: it runs in the renderer, so it resolves against the request's `X-Boathouse-Client`; `AudioCapture` in `@boathouse/protocol` is `probe()`, `start({micDeviceId?}) -> {me, them?}`, `stop()`). The `meetings` manifest carries the provider declarations with `impl: undefined` (the server only knows ids, labels and platforms); the implementations live in the renderer under the same ids. The start dialog reads `resolved` from `GET /api/capabilities` (the most specific provider whose `probe()` the client can pass), shows what it resolved to, and lets the owner override through `PUT /api/capabilities/audio-capture`. The providers, most specific first:

- **`sck`** (macOS): a small Swift ScreenCaptureKit helper (SCStream audio only, piped to the renderer). It needs a signed native binary and packaging that does not exist yet, so it is the build step the owner decision below gates; until it exists the provider is declared but `probe()` is `unavailable`.
- **`loopback`** (Windows today, macOS if a later Electron supports it). Main registers `session.setDisplayMediaRequestHandler((req, cb) => cb({ video: <first screen source from desktopCapturer>, audio: 'loopback' }))` only while a meeting is starting; renderer calls `getDisplayMedia({video: true, audio: true})`, stops and discards the video track, keeps the audio track. If the stream has no audio track, `probe()` is `unavailable`. Needs Screen Recording permission on macOS.
- **`pipewire`** (Linux): the PipeWire monitor source, same renderer code path as `device` with the monitor picked automatically.
- **`device`** (virtual input device). The owner has installed a loopback driver (BlackHole, Loopback) and routed output through it. The start dialog lists `enumerateDevices()` audio inputs; the owner picks one as "System audio" (remembered). Works on macOS 13+ today. Settings shows a 3-line how-to with the driver name; Boathouse installs nothing.
- **`mic`** (mic only; also what a phone gets). Track "Them" is absent. The meeting page shows a standing note: "Recording your microphone only. Others are heard only if your speakers are audible to the mic; use headphones and you will miss them. Set up system audio in Settings > Meetings." Everything is labeled "Me" and the summary prompt is told it is a one-sided capture.

The Swift ScreenCaptureKit helper (`sck`) is the proper macOS fix; the slot is the seam for it, so adding it later changes no other code.

Mic: `getUserMedia({audio: {deviceId?, echoCancellation: true, noiseSuppression: true}})`.

**Chunking.** One `MediaRecorder` (`audio/webm;codecs=opus`) per track. A timeslice chunk is not a standalone file (only the first has the header), so the recorder is stopped and restarted every 30 s; each stop yields a complete webm. The gap is a few ms. # ponytail: restart gaps can clip a word; overlapped dual recorders if it matters.

- Silence gate: an `AnalyserNode` keeps the max RMS of the window; a chunk under a fixed threshold (and never above it) is not uploaded. This saves cost and avoids Whisper-style hallucinated text on silence.
- Each chunk is `{track, seq, t0 (ms since start), bytes}`. Upload: `POST /api/meetings/:id/chunks?track=&seq=&t0=` with the raw body. On failure, retry with backoff from an in-memory queue capped at 20 chunks per meeting; overflow drops the oldest and shows "Some audio could not be transcribed".
- Keep-audio setting on: before upload the chunk is also written by main (IPC `meeting:keepChunk`) to `userData/meetings/<id>/<track>-<seq>.webm`, mode 0600. Off (default): audio exists only in renderer memory and is gone once uploaded. There is nothing to delete. "Retranscribe" exists only for kept audio.

**Indicator.** A red "Recording 12:03 · Me + Them" pill is pinned in the rail on every page; the card in chat shows the same. Window close while recording asks "Keep recording?"; quit stops and finalizes. Stop-all releases every track (`track.stop()` in a single `finally`).

**Permissions.** Reuses the microphone permission path from the voice spec. Main's `lockDownSession` already has to allow audio capture (voice work); Screen Recording is only touched by the `loopback` provider.

### Server: `meetings` plugin (`plugins/meetings/`)

- Manifest: `id: 'meetings'`, `icon: 'mic'`, `defaultEnabled: true`, `suggestable: false`, `collections: ['meetings', 'meeting_segments']`.
- `consumes: ['transcriber']`. `status(ctx)` comes from `ctx.slots.status('transcriber')`: `ready` when the chosen transcriber is ready, else `needs_connection` with the provider's hint (for `openai`: "Add an OpenAI key to record meetings"). Start is disabled with that hint.
- `Meeting = {id, agentId, title, calendarEventId?, attendees?: string[], state: 'recording'|'processing'|'ended'|'failed', startedAt, endedAt?, notes, tracks: {me: true, them: <audio-capture provider id>|'none'}, fileId?, error?}`. `MeetingSegment = {id: '<meetingId>:<track>:<seq>', meetingId, track: 'me'|'them', seq, t0, text}`. `agentId` is the owning Bot; `onAgentDelete` deletes its meetings and segments.
- **Transcriber** is the slot's `Transcriber` interface (`slots.ts`). Each chunk resolves it with `ctx.slots.get('transcriber', { agent })` (per chunk, so a swap applies from the next chunk), calling `transcribe({bytes, mime}, { prompt })`. `prompt` is the meeting title plus the last ~200 chars of that track, for continuity and names. There is no `openAiTranscriber` and no `ctx.meetings.transcriber`: the OpenAI code stays in the voice plugin's provision (model `gpt-4o-transcribe`, fallback `whisper-1`).
- **Routes** (owner auth):
  - `POST /api/meetings {agentId?, title?, calendarEventId?, system: <audio-capture provider id>|'none'}` creates the meeting, adds the card to the owning Bot's chat, returns it. One live meeting at a time (409 otherwise).
  - `PUT /api/meetings/:id/notes {text}` (cap 200 KB).
  - `POST /api/meetings/:id/chunks?track&seq&t0`: raw body, 5 MB cap (Hono `bodyLimit`), 60 requests/min per meeting. Transcribes, upserts the segment (same id replaces, so retries are idempotent), returns `{text}`. Empty or whitespace results store nothing. `502 {error:'provider'}` with a plain sentence; never echoes the key or upstream bodies. A `SlotError` from the transcriber maps to `503 {error:'provider_unavailable'}`.
  - `GET /api/meetings/:id/segments?after=<n>`: the renderer polls every 5 s for the live view (no new SSE channel).
  - `POST /api/meetings/:id/end`: state `processing`, waits up to 90 s for in-flight chunks, then runs the summary job. Returns immediately.
  - `POST /api/meetings/:id/summarize`: re-run after the owner edits notes; writes a new version of the same file.
  - `GET /api/meetings`, `GET /api/meetings/:id`, `DELETE /api/meetings/:id` (removes notes, transcript and the enhanced-notes Library file with its versions; 409 while recording).
  - `GET /api/meetings/upcoming`: next calendar events within 10 minutes that have another attendee or a video link. Empty when Google is not connected. Uses the calendar helper from the Google plugin; nothing is cached.
- **Summary job** (`summarize.ts`): one `ctx.claude.review` call (structured `{markdown}`), no tools, never inside a turn. Input: title, date, attendees, the owner's notes, the merged transcript as `Me:` / `Them:` lines with `[mm:ss]`. The system prompt: keep every owner line verbatim and in order; add detail under each as nested italic bullets drawn only from the transcript; then `## Decisions` and `## Action items` (`- [ ] Owner: what, by when`); say "Not discussed" rather than guess; if the capture was mic-only, say the other side is missing. Output file `Meeting - <title> - <YYYY-MM-DD>.md`. **Guard (code, not prompt):** after the call, every non-empty owner line must appear verbatim in the markdown; any missing lines are appended under "Your original notes". Long transcripts (over ~100k characters) are summarized in slices first and merged. Created through the `files` plugin's `createFile(ctx, agentId, name, text, 'agent', 'plugin:meetings')`, so it opens beside chat like any Bot file and is versioned. Because its source is a plugin, `file_read` of it taints (it paraphrases other people's speech).
- **Merge and echo.** Segments sort by `t0`, then `them` before `me`. A `me` segment that overlaps a `them` segment within 5 s and shares more than 80% of its words is dropped (speaker bleed into the mic). # ponytail: word overlap, not acoustic echo cancellation.
- **Tools** (all scoped to meetings the calling Bot owns): `meeting_list {limit?}`, `meeting_get {id}` (title, time, attendees, notes, `fileId`), `meeting_transcript {id, from?, to?}` (by minute; capped at 60 KB per call). `untrusted: ['meeting_transcript']`. No tool starts or stops recording. Hot: `meeting_get`. Guide text: "Meeting notes are files; use meeting_transcript only for exact quotes; follow-ups use gmail_draft/tasks and need the owner's approval in a tainted turn."
- **Crash recovery** (`migrate`): a meeting still `recording` with no chunk for 3 minutes is moved to `processing` and summarized with what exists.
- **Widget** `meetings.card` (declared in the manifest, posted with `ctx.tx.add`, updated in place): `data {meetingId, title, state: 'live'|'processing'|'ended'|'failed', startedAt, endedAt?, hasThem, fileId?}`; `fallback` e.g. `Meeting "Standup": ended, 24 min`. Buttons (Open notes, Stop) are client-side navigation and recorder calls, not server widget actions. If the widgets work is not merged, the card is skipped and everything else works.

### Desktop UI

- **`/meeting` slash command** (owner request 2026-10-21), added to `lib/commands.ts`:
  - **`/meeting [title]`:** when nothing is recording, opens the Start dialog with the current chat's Bot preselected and the title prefilled (from the argument, else the current calendar event).
  - **`/meeting stop`:** when a meeting is recording, stops it. A bare `/meeting` while recording shows the live meeting page.
  - **`/meeting` with no OpenAI key:** shows the "Add an OpenAI key to record meetings" hint.
  - **Bots can't trigger it:** it's an owner UI command, not a tool.
  - **Tests:** cover the parser cases.
- **Rail quick menu:** "Start meeting" (choose Bot, default `main`; title prefilled from the calendar event). **Banner** when `/upcoming` returns an event: "Standup starts in 2 min. Take notes?" Polled every 60 s only while the app is open and meetings is enabled; setting `meetings.suggest` (default on).
- **Start dialog:** Bot, title, system-audio source (`resolved` from `GET /api/capabilities`, shown as "Auto (<label>)", with an override select that calls `PUT /api/capabilities/audio-capture`), the first-time **consent reminder**: "Tell the people on the call you are recording and transcribing. The law in many places requires everyone's consent." with a "Copy a line to say" button and "Got it" (stored once in local settings; the persistent pill is the ongoing reminder).
- **Meeting page** (opens in the right pane like a Bot file): title, a monospace `<textarea>` for notes, a collapsed "Live transcript" drawer, the pill, Stop. After Stop: "Writing your notes..." then the file opens in the same pane.
- **Settings > Meetings** (local, per device): keep raw audio (default off), default Bot, mic device, system-audio device, suggestions on/off, how-to for the `device` provider.

## Constraints

- No new dependency. `MediaRecorder`, `AnalyserNode`, `fetch`, Hono `bodyLimit`.
- Transcript and notes are stored in the server database; in remote-server mode that is the server host's disk, and audio chunks pass through that host on the way to OpenAI. The consent copy and Settings say so.
- Cost, for the owner's awareness: gpt-4o-transcribe is on the order of $0.006 per audio minute per track; the silence gate roughly halves a typical two-track hour.

## Tests

Server (`node:test` via `tsx --test`, `assert/strict`, flat `src/meetings.test.ts`; no network, no real model):

- Fakes: `FakeTranscriber` registered as a provider plugin and chosen with `slotDefaults` (returns `"<track>#<seq>"`, or a scripted text/err per call, records the `prompt` it got; it also runs through `transcriberContract`), a fake `claude.review` that echoes owner lines or deliberately drops one, a fake clock, fake audio chunks (`Buffer.from('x')`).
- Chunk route: upsert is idempotent (same seq twice leaves one segment), empty text stores nothing, 413 over the cap, 415 on a bad type, 429 over the rate, a provider error returns 502 with no key in the body, `prompt` carries the title and previous tail.
- Merge: ordering by `t0`; echo dedupe drops the mic copy of a `them` line but keeps a genuine overlapping `me` line with different words.
- Summary: the guard re-adds a dropped owner line under "Your original notes"; a mic-only meeting tells the model the other side is missing; a transcript over the cap goes through slices; the file is created through `createFile` with source `plugin:meetings`; running `summarize` twice makes version 2 of the same file.
- Lifecycle: one live meeting only (409); `end` waits for in-flight chunks then times out at 90 s on the fake clock; `migrate` finalizes a stale `recording` meeting; `status()` is `needs_connection` when the chosen transcriber is not ready (fake provider with `status` toggled).
- Tools: a Bot sees only its own meetings; `meeting_transcript` result taints the turn; no tool can start recording; `onAgentDelete` removes meetings and segments.

Desktop renderer (pure logic, no component harness, as in the voice work):

- `chunker` with a fake `MediaRecorder` factory and fake clock: rotates every 30 s, flushes the final partial chunk on stop, drops silent windows, numbers `seq` per track, never leaves a recorder running after `stop()` (even if `start` of the next throws).
- Each renderer provider (`loopback`, `device`, `pipewire`, `mic`, and `sck` once built) runs `audioCaptureContract` with a fake `mediaDevices`/`getDisplayMedia` (`probe`, `start` yields `me`, `stop` ends every track, a second `start` is refused); `probe()` of `loopback` is `unavailable` when the stream has no audio track, and the `mic`-only note shows when `them` is absent.
- `uploadQueue`: retries with backoff, caps at 20, drops oldest.
- `upcoming` picker: ignores solo events and past events, picks the soonest within 10 min.

Manual checklist (macOS, with the app packaged-like dev run):

1. No OpenAI key: Start is disabled with the hint. Add a key: it enables.
2. First start shows the consent reminder once; the second start does not.
3. Mic-only: pill says "Me", the page shows the one-sided note. Speak: the live drawer fills within about 40 s. Silence uploads nothing.
4. With BlackHole routed as output and picked: play a YouTube clip; lines appear as "Them". Pause the mic muted: only "Them".
5. Type bullets, Stop: the file opens in the pane with your bullets verbatim, italics detail, Decisions and Action items. Edit notes, Regenerate: a version 2 appears in History.
6. Ask the owning Bot "what did they decide?" and "draft a follow-up to Sam": it reads the file; the Google draft appears as a card; sending still holds 90 s.
7. Close the window mid-meeting: prompted. Quit: the orange mic dot disappears within a second; the next launch shows the meeting ended with a summary.
8. Keep audio off: `userData/meetings` does not exist. On: chunks exist with 0600 mode, and Retranscribe works.
9. Calendar event in 2 minutes: banner appears; dismissing it starts nothing.
10. Screenshots: start dialog, live page, processing, ended card, Settings > Meetings (with and without system audio).

## Decided by Claude (owner may override)

- Ship with the `loopback` (probe), `device` and `mic` providers now, with `sck` declared but gated on the owner decision below. macOS system audio via Electron 33 is not possible, so until `sck` exists the honest default on a stock Mac is mic-only with a clear note, and BlackHole (`device`) is the supported way to get "Them".
- Transcription goes through the server (same path and key handling as dictation), not directly from the renderer.
- Audio is memory-only by default, never written to disk; keep-audio is a per-device setting.
- Owner lines are verbatim and enforced in code; AI additions are nested italics. Markdown file, not a canvas.
- The summary file does not embed the transcript; the Bot reads it with `meeting_transcript`.
- Transcripts are untrusted content (taint), and the summary file is tainted-by-source.
- No tool lets a Bot start or stop recording.
- The consent reminder is shown once; the always-visible pill is the standing reminder.
- `defaultEnabled: true`; it does nothing until the owner clicks Start.

## Depends on

- **Soft:** `swarm/files` (`createFile`; without it, fall back to a `doc` artifact entry and say so in the PR), `swarm/apps` (Google calendar helper for `/upcoming`, Apps row), widgets spec (`meetings.card`), voice spec (the `transcriber:openai` provision, permission handler), `swarm/providers` (`resolveKey`). The capability-slots spec is implemented and is not soft. Each missing piece degrades as noted above.
- In `build` today: plugin hooks, `claude.review`, `ctx.tx`, local settings, owner-auth routes.

## Left to the builder

- Silence threshold value, chunk length tuning (30 s is the starting point), bitrate.
- Exact prompt wording for the summary; the slice size for long transcripts.
- Visual design of the pill, drawer and card within the tokens; copy.
- How the card's client-side buttons hook into the widgets renderer registry.
- Whether Retranscribe ships in v1 (it is small once keep-audio exists).

## Decisions the owner should confirm

1. Build `sck` (the Swift ScreenCaptureKit helper, now a provider of the `audio-capture` slot) before shipping, or accept mic-only plus BlackHole (`device`) on macOS for now. Electron upgrade is the other route (`loopback` on macOS).
2. Audio passing through a remote server host in remote mode (versus transcribing from the Mac directly).
3. Default Bot `main` for the notes file.

## Packaging requirements (for branch `pkg` / the electron-builder config)

The repo has no electron-builder config on this branch (`b3/voice` adds `packages/desktop/electron-builder.yml` and `build/entitlements.mac.plist`). Whichever lands, the packaged app needs:

- `mac.extendInfo`: `NSMicrophoneUsageDescription` ("Boathouse records your microphone only while a meeting is being recorded or you dictate."), `NSScreenCaptureUsageDescription` ("Boathouse captures system audio, never the screen contents, only while a meeting is being recorded."). The sck helper is a child process, so macOS attributes its Screen Recording permission to Boathouse.app and shows these strings.
- Entitlements (hardened runtime): `com.apple.security.device.audio-input`. The helper needs no extra entitlement but must be signed with the same identity and notarized.
- `extraResources`: `resources/native/boathouse-sck` -> `native/boathouse-sck` (produced by `pnpm --filter @boathouse/desktop build:sck`; `binaryPath` looks there when `app.isPackaged`). Do not rely on the first-use `swiftc` compile in a packaged app.
- Dev runs under Electron's identity, so the TCC prompts name "Electron".
