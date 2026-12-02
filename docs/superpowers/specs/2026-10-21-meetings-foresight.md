# Meetings: Foresight-style features, done better

Status: spec, 2026-10-21. Branch `meetings-foresight` off `meetings-plugin` (meetings as a plugin with local whisper.cpp; not merged yet). Builds on `2026-10-22-meetings-design.md`.

## Goals

1. **Notes that grow from shorthand.** The notes editor sits beside the live transcript. Nate's typed shorthand is expanded into full notes from the transcript, live (every ~45 s while something changed) and at the end. Every added detail links back to the transcript line it came from.
2. **Q&A after a meeting.** Ask a question about one meeting or across all meetings; answers cite timestamps that open the transcript at that spot.
3. **Live answers during a call.** When a question or topic comes up, a card shows the matching passage from Nate's documents, through a small `Retrieval` interface. Served by the `retrieval` slot (hybrid-rag) over the Bot's and its crews' files; a ripgrep keyword fallback when no provider is ready.
4. **Speaker labels.** `me` and `them` are already separate tracks. The `them` track gets diarization (whisper.cpp `-tdrz` speaker turns, then a local voiceprint clusterer); Nate can rename speakers, and names are remembered across meetings by voiceprint.
5. **Echo cancellation.** A call played through speakers must not be transcribed twice: AEC on the mic via getUserMedia constraints, plus dedup across tracks by text and time overlap.
6. **Model choice.** Nate picks the transcriber engine and model size, and the notes/summary model (any connected provider), with the end-of-meeting summary optional.
7. **No auto-launch at login, no telemetry.** Verified: nothing in `packages/desktop/src/main` calls `setLoginItemSettings`, and nothing in the app reports usage anywhere. Neither is added. The only network calls are the chosen model and transcriber providers and the whisper model download from Hugging Face.

## Non-goals

- Joining calls, video, screen. Diarizing the `me` track (it is Nate). Real-time (sub-second) expansion.
- A vector index: `hybrid-rag` owns that. Apple on-device models: when that provider lands in `providers/router.ts` it shows up in the picker by itself; nothing is stubbed here.

## Design

### Data (protocol)

- `MeetingSegment` gains `speaker?: string` (speaker id, `them` track only) and `t1?: number` (end ms, when the engine gave timestamps).
- `MeetingSpeaker { id: string; name: string; print: number[]; meetings: number; updatedAt: number }` in collection `meeting_speakers`. Ids are `spk_<uid>`; default name `Speaker 1..n` per meeting order of first appearance.
- `Meeting` gains `expanded?: string` (last expanded notes, markdown) and `expandedAt?: number`.
- `MeetingHint { id: string; meetingId: string; segmentId: string; t0: number; query: string; hits: RetrievalHit[]; createdAt: number }` in collection `meeting_hints`.
- `RetrievalHit { source: 'file' | string; title: string; snippet: string; score: number; fileId?: string; agentId?: string; path?: string; line?: number }`.
- `MeetingPrefs { notesModel: string; summary: boolean; liveExpand: boolean; liveAnswers: boolean; diarize: boolean }`. Server-side (kv keys `meetings.*`), defaults `{ notesModel: '', summary: true, liveExpand: true, liveAnswers: true, diarize: true }`. `notesModel: ''` = the reviewer model, as today.

### Transcript links

A transcript reference is a markdown link `[mm:ss](meeting:<meetingId>?t=<ms>)`. The server's notes/answers prompts are told to cite this way and the server rewrites any `[mm:ss]` it finds without a link into one. `Markdown.tsx` intercepts `meeting:` hrefs: open the meeting page beside chat and emit `meeting:seek` on the bus with `{ id, t }`; the page scrolls to and highlights the nearest segment.

### Server: `plugins/meetings`

**Diarization (`diarize.ts`, whisper.ts).** For the `them` track, when the chosen whisper model ends in `-tdrz` and `prefs.diarize`, whisper runs without `-nt`; its `[hh:mm:ss.mmm --> hh:mm:ss.mmm] text [SPEAKER_TURN]` lines are parsed into turns with ms offsets. The transcriber returns `{ text, turns?: { t0, t1, text }[] }` (`Transcriber.transcribe` result gains optional `turns`). For each turn the 16 kHz mono wav (ffmpeg already makes it) is sliced and a voiceprint computed: 24 log-energy bands from a 512-point FFT on 32 ms frames, mean and std over the turn, L2-normalized (48 numbers). ponytail: naive spectral print, not a speaker-embedding model. Turns under 1 s are attached to the previous speaker. Clustering is incremental: compare to the meeting's speakers (and then all stored speakers) by cosine; under threshold 0.25 join and update the running mean, else a new speaker. Each turn becomes its own segment `id: <meeting>:them:<seq>:<i>` with `speaker`. Nothing of this runs for OpenAI transcription or non-tdrz models (segments stay unlabeled, UI shows "Them"). A `MeetingSpeaker` row is written per speaker with `meetings` incremented per meeting it appears in. Audio is still never written anywhere but the temp wav whisper already uses.

**Speakers routes.** `GET /api/meetings/:id/speakers` -> `MeetingSpeaker[]` for the meeting. `PUT /api/meetings/speakers/:id { name }` renames (max 60 chars) and so applies to every meeting that speaker appears in (remembered across meetings). `lineOf` prints the speaker name instead of "Them" when known.

**Dedup (`merge.ts`).** Keep sorting and the bleed rule but do it on word spans: for a `me` segment whose window overlaps a `them` segment within 5 s (or by `t0..t1` when known), find the longest common word run; if it is >=3 words and covers >60% of the `me` words, drop the `me` segment; if it covers a run of >=4 words but less, cut that run out of the `me` text and keep the rest. Pure, tested.

**AEC (renderer).** `micStream` already asks for `echoCancellation: true`; keep it, and when a system source is active also set `autoGainControl: false` so the far side stays quiet in the mic. Chromium on macOS uses the system AEC, which references everything the Mac plays. The dedup above is the backstop.

**Retrieval (`packages/server/src/retrieval.ts`).** `interface Retrieval { search(q: string, o: { agentId: string; limit?: number }): Promise<RetrievalHit[]> }`. `getRetrieval(ctx)` returns the test override if set, else the `retrieval` slot (owners = Bot + its crews, kinds `['file']`, hits mapped to `RetrievalHit`, `strong` from the slot), else `ripgrepRetrieval(ctx)` when the slot is unavailable: keywords = words of `q` minus stopwords, min 3 chars, max 6; runs `rg --json -i -n -m 5 --max-filesize 2M -e <kw>...` over the Bot's `filesDir` (and `@crew` dirs it can read), scores a file by distinct keywords hit, snippet = the best line plus one line of context; falls back to a JS scan of the files store when `rg` is not on PATH. ponytail: keyword hit count, not ranking; `strong` (the bar for unprompted live hints) is the slot's flag, or >= 2 keywords on the ripgrep path.

**Live answers (`hints.ts`).** After a segment is stored, if `prefs.liveAnswers` and the text looks like a question or a topic cue (`?`, or starts with who/what/when/where/why/how/do we/did we/can we/what about/remind me), build the query from that segment plus the previous one, run retrieval, and if any hit scores >= 2 store a `MeetingHint`. At most one hint per 20 s per meeting. `GET /api/meetings/:id/hints?after=<createdAt>` returns them. `POST /api/meetings/:id/lookup { q }` runs retrieval on demand and returns hits without storing.

**Expansion (`expand.ts`).** `POST /api/meetings/:id/expand` -> `{ markdown }`, also saved on the meeting. Prompt: the owner's shorthand verbatim and in order, each line followed by nested italic detail from the transcript with a `[mm:ss](meeting:..)` link per detail; unknown shorthand stays as typed; no Decisions/Action items (that is the end summary). Transcript given as `[mm:ss] Name: text` lines inside the `<transcript>` block (same defang as today), capped to the last 60 KB. Uses `prefs.notesModel || reviewerModel`. The renderer calls it at most every 45 s while recording and only when notes or segments changed; one in flight at a time (409 otherwise).

**Summary (`summarize.ts`).** Same as today plus: the prompt cites `[mm:ss](meeting:..)` links; the model is `prefs.notesModel || reviewerModel`; when `prefs.summary` is off the file is written without a model call: the owner's notes, then the last expanded notes (if any), then the transcript with speaker names. The owner-lines guard stays.

**Q&A (`ask.ts`).** `POST /api/meetings/ask { q, meetingIds?: string[], agentId? }` -> `{ answer, meetings: { id, title }[] }`. Scope: the given meetings, else all ended meetings of the Bot. Context: for each meeting, segments scored by keyword overlap with `q`; take the top 5 meetings by score and for each the hit windows (+-90 s around hits, merged), capped at 40 KB total; one meeting means its whole transcript up to 60 KB. Prompt: answer from the transcript only, cite every claim with `[mm:ss](meeting:<id>?t=<ms>)` and the meeting title when more than one, say "Not in the transcript" otherwise. A Bot tool `meeting_search { q, limit? }` returns the matching lines across the Bot's meetings (untrusted, taints). No tool answers questions with a model call: the Bot does that itself from the lines.

**Prefs.** `GET /api/meetings/prefs`, `PUT /api/meetings/prefs` (partial). Transcriber engine and whisper model size stay where they are (`/api/capabilities` `transcriber`, `/api/voice/local/model`); the Meetings settings page shows the same controls.

### Renderer

- **Meeting page, live:** two columns (stacked under 720 px): left the shorthand editor (as today) with the expanded notes rendered below it (Markdown, links clickable); right the transcript with speaker names (click a name to rename, applies everywhere), the live-answer cards at the top of that column (passage, source title, Open, dismiss) and a "Look up" input. Seek highlights a line. Expansion runs on the 45 s cadence; a small "Expanding..." label while in flight; "Expand now" button.
- **Meeting page, past:** notes (owner + expanded) left, transcript right, an **Ask** box under the transcript with the answer rendered as Markdown. Rename speakers here too.
- **Meetings app page:** an "Ask across meetings" box above the list.
- **Settings (Apps > Meetings):** Transcription engine + model size (same controls as Settings > Voice, extracted to `TranscriberFields`), Notes model (`ModelField`, "Same as reviewer"), switches: Write enhanced notes when a meeting ends, Expand notes live, Live answers from my documents, Label speakers.
- `Markdown.tsx`: `meeting:` links open the meeting and seek.
- `api.ts`: `meetingExpand`, `meetingAsk`, `meetingHints`, `meetingLookup`, `meetingSpeakers`, `renameSpeaker`, `meetingPrefs`, `setMeetingPrefs`.

## Testing

Typecheck plus the relevant test files, one at a time: `packages/server/src/meetings.test.ts`, `packages/server/src/plugins/voice/whisper.test.ts`, new `packages/server/src/plugins/meetings/diarize.test.ts`, `packages/server/src/retrieval.test.ts`, and the desktop `src/test/meetings*.test.ts` files.

## Gaps to state in the PR

- The voiceprint is a spectral heuristic; two similar voices can merge. Upgrade path: a real speaker-embedding model behind the same `print: number[]`.
- Without a ready retrieval provider, lookups are keyword-only (ripgrep).
- Chromium AEC does not cancel audio played by another output device (external speakers on a different interface): the dedup still catches it.
