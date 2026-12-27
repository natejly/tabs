// The meeting recorder: one singleton store (useSyncExternalStore-compatible) that runs a meeting end to end.
import type { Meeting, MeetingHint, MeetingNoteBullet, MeetingSegment, MeetingSpeaker, MeetingSuggestion } from '@boathouse/protocol'
import { api, errText } from '../../../api'
import type { PanelItem } from '../../../lib/panel'
import { audioInputs, clientPlatform, micStream, resolveProvider, systemSources, type Pick, type Source } from './captureSlot'
import { createChunker, type Chunk, type Rec } from './chunker'
import { autosave } from '../../../lib/editing'
import { EXPAND_EVERY_MS, shouldExpand } from './expand'
import { createUploadQueue, retryableUpload } from './uploadQueue'
import { encodeWav16k } from './wav'

export interface DialogInit { agentId?: string; title: string; calendarEventId?: string; attendees?: string[] }
export interface RecState {
  phase: 'idle' | 'starting' | 'recording' | 'processing'
  meeting: Meeting | null
  /** Local clock at start: the pill and page derive elapsed from this. */
  localStart: number
  notes: string
  segments: MeetingSegment[]
  speakers: MeetingSpeaker[]
  hints: MeetingHint[]
  /** Server meeting prefs, fetched at start. */
  prefs: { liveExpand: boolean; liveAnswers: boolean }
  expanded: string
  expanding: boolean
  /** Capture is paused: no audio is cut or sent, the streams stay open so Resume is instant. */
  paused: boolean
  /** Live screen: the assist cards and running notes, and whether a model call is in flight. */
  suggestions: MeetingSuggestion[]
  liveNotes: MeetingNoteBullet[]
  liveBusy: boolean
  hasThem: boolean
  lostAudio: boolean
  error: string | null
  dialog: DialogInit | null
}
export interface StartOpts { /** The recording reminder was acknowledged (the dialog's "Got it"). */ consented: boolean; agentId?: string; title?: string; calendarEventId?: string; attendees?: string[]; providerPick: Pick; micDeviceId?: string; systemDeviceId?: string }
interface Host { openBeside(item: PanelItem, agentId?: string): void; closeTab(key: string): void }

const idle: RecState = { phase: 'idle', meeting: null, localStart: 0, notes: '', segments: [], speakers: [], hints: [], prefs: { liveExpand: false, liveAnswers: false }, expanded: '', expanding: false, paused: false, suggestions: [], liveNotes: [], liveBusy: false, hasThem: false, lostAudio: false, error: null, dialog: null }
let state = idle
const subs = new Set<() => void>()
const set = (p: Partial<RecState>) => { state = { ...state, ...p }; subs.forEach((f) => f()) }
let host: Host | null = null
let overlayVisible = false
let fastSilenceMs = 700 // meeting pref, read at start
/** The assist overlay is open: the `them` chunker cuts at pauses (chunker FAST_*). */
export const setOverlayVisible = (on: boolean) => { overlayVisible = on }

interface Run { meeting: Meeting; chunkers: ReturnType<typeof createChunker>[]; build(seq0: { me: number; them: number }): ReturnType<typeof createChunker>[]; tracks: ('me' | 'them')[]; pausing?: Promise<void>; seq: { me: number; them: number }; release: (() => unknown)[]; timers: ReturnType<typeof setInterval>[]; queue: ReturnType<typeof createUploadQueue<Chunk>> }
let run: Run | null = null
let cancelStart: (() => Promise<void>) | null = null // set while a start is in progress
let exp = { notes: '', count: 0, at: 0 } // what the last expansion saw
// Latest text wins: a slow save cannot overwrite a newer one, and a failed save stays pending.
const notesSave = autosave(async (text) => {
  const id = run?.meeting.id
  if (!id) return
  await api.meetingNotes(id, text)
}, 800)

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** How long stop() waits for the last audio with the microphone still on. Under main's own wait for "Stop and close" (5 s, main/sck.ts). */
const LAST_AUDIO_MS = 3000

function mediaRec(stream: MediaStream): Rec {
  const mr = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' })
  const parts: Blob[] = []
  mr.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
  const done = () => new Blob(parts, { type: 'audio/webm' })
  return {
    start: () => mr.start(),
    stop: () => new Promise<Blob>((res) => { if (mr.state === 'inactive') return res(done()); mr.onstop = () => res(done()); mr.stop() }),
  }
}
// ponytail: ScriptProcessorNode (deprecated, runs on the main thread, ~85 ms blocks at 4096 frames) over an AudioWorklet to stay in one file; a busy UI thread could drop blocks. Move to a worklet if chunks glitch.
function pcmRec(m: ReturnType<typeof rmsSource>): Rec {
  const blocks: Float32Array[] = []
  let sp: ScriptProcessorNode | undefined
  return {
    start() {
      sp = m.ctx.createScriptProcessor(4096, 1, 1)
      sp.onaudioprocess = (e) => { blocks.push(new Float32Array(e.inputBuffer.getChannelData(0))) }
      m.src.connect(sp); sp.connect(m.ctx.destination) // it only runs when connected on; its output is silence
    },
    async stop() {
      if (sp) { sp.onaudioprocess = null; m.src.disconnect(sp); sp.disconnect() }
      return new Blob([encodeWav16k(blocks, m.ctx.sampleRate) as BlobPart], { type: 'audio/wav' })
    },
  }
}
// ponytail: sampled every 100 ms, so a very short word can slip under the silence gate; use an AudioWorklet peak if it matters.
function rmsSource(stream: MediaStream) {
  const ctx = new AudioContext()
  const an = ctx.createAnalyser()
  an.fftSize = 2048
  const src = ctx.createMediaStreamSource(stream)
  src.connect(an)
  const buf = new Float32Array(an.fftSize)
  return { ctx, src, rms() { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.sqrt(s / buf.length) } }
}

async function flushNotes() {
  for (let i = 0; i < 3 && notesSave.dirty; i++) await notesSave.flush()
}

/** Expand now (button) or on the cadence (`auto`). A 409 means one is already running: ignore it. */
async function expand(auto = false) {
  const r = run
  if (!r || state.expanding) return
  if (auto && !shouldExpand({ lastNotes: exp.notes, notes: state.notes, lastCount: exp.count, count: state.segments.length, inFlight: false, lastAt: exp.at, now: Date.now() })) return
  const prev = exp
  exp = { notes: state.notes, count: state.segments.length, at: Date.now() }
  set({ expanding: true })
  try {
    await flushNotes()
    const { markdown } = await api.meetingExpand(r.meeting.id)
    if (run === r) set({ expanded: markdown })
  } catch { exp = { ...prev, at: exp.at } /* 409 busy or offline: retry on the next tick */ } finally { set({ expanding: false }) }
}

/** The 5 s poll while recording: segments, speaker names and new live-answer cards. */
async function poll(id: string) {
  const after = state.hints.reduce((m, h) => Math.max(m, h.createdAt), 0)
  const [segments, speakers, hints] = await Promise.all([
    api.meetingSegments(id), api.meetingSpeakers(id).catch(() => state.speakers),
    state.prefs.liveAnswers ? api.meetingHints(id, after).catch(() => []) : Promise.resolve([]),
  ])
  set({ segments, speakers, ...(hints.length ? { hints: [...state.hints, ...hints.filter((h) => !state.hints.some((x) => x.id === h.id))].slice(-5) } : {}) })
}

/** The live screen's suggestions and running notes. The server rate limits and skips unchanged calls, so a failure or a held-back answer is fine to ignore. */
async function live(id: string) {
  if (state.paused || state.liveBusy || state.phase !== 'recording') return
  set({ liveBusy: true })
  try {
    const r = await api.meetingLive(id)
    if (state.meeting?.id === id) set({ suggestions: r.suggestions, liveNotes: r.notes })
  } catch { /* offline or no key: the cards simply do not change */ } finally { set({ liveBusy: false }) }
}
/** How often the live screen asks for new cards (the server holds a call back to its own minimum gap). */
export const LIVE_EVERY_MS = 10_000

export const recorder = {
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f) } },
  getSnapshot: () => state,
  /** The app shell tells the recorder how to open panes (it lives outside React). */
  attach(h: Host) { host = h; return () => { if (host === h) host = null } },
  openDialog(init: DialogInit) { set({ dialog: init }) },
  /** Cancel. A meeting that is still starting does not go on out of sight. */
  closeDialog() { void cancelStart?.(); set({ dialog: null }) },
  setNotes(text: string) {
    set({ notes: text })
    notesSave.change(text)
  },
  expandNow: () => expand(),
  async refreshSpeakers() { if (state.meeting) set({ speakers: await api.meetingSpeakers(state.meeting.id).catch(() => state.speakers) }) },
  clearError() { set({ error: null }) },

  async start(o: StartOpts): Promise<void> {
    if (state.phase !== 'idle') throw new Error('A meeting is already recording')
    notesSave.cancel()
    if (!o.consented) throw new Error('Read the recording reminder and choose "Got it" first')
    set({ phase: 'starting', error: null })
    const release: Run['release'] = []
    // Before the microphone opens, not after: a window that closes meanwhile would hide a meeting that is about to record.
    void window.desktop.meetings?.setRecording(true).catch(() => {})
    const freeAll = () => Promise.allSettled(release.splice(0).map((f) => f()))
    let closing: Promise<void> | null = null
    const close = cancelStart = () => (closing ??= freeAll().then(() => { void window.desktop.meetings?.setRecording(false).catch(() => {}) }))
    /** After every wait below: a stop that came during it ends the start here. */
    const go = () => { if (closing) throw new Error('Stopped') }
    let made: string | null = null // the meeting's id once the server has it
    try {
      const [setup, sp] = await Promise.all([api.meetingsSetup(clientPlatform()), api.meetingPrefs().catch(() => null)])
      go()
      if (!setup.transcriber.ready) throw new Error(setup.transcriber.hint || 'Set up transcription on the Meetings page')
      const sck = await (window.desktop.meetings?.sck.available().catch(() => false) ?? false)
      go()
      const provider = resolveProvider(setup, o.providerPick, { sck, deviceChosen: !!o.systemDeviceId }, clientPlatform())
      const mic = await micStream(o.micDeviceId, { withSystem: provider !== 'mic' })
      release.push(() => mic.getTracks().forEach((t) => t.stop()))
      go()
      let them: Source | null = null
      if (provider !== 'mic') { them = await systemSources[provider](o.systemDeviceId, () => set({ lostAudio: true })); release.push(them.stop) }
      go()
      const meeting = await api.meetingStart({ agentId: o.agentId, title: o.title?.trim() || undefined, calendarEventId: o.calendarEventId, attendees: o.attendees, system: provider })
      made = meeting.id
      go() // no more waits from here on

      const startedAt = Date.now()
      const queue = createUploadQueue<Chunk>({
        send: (c) => api.meetingChunk(meeting.id, c.track, c.seq, c.t0, c.blob, { fast: c.fast, end: c.end }),
        wait: sleep,
        retryable: retryableUpload,
        onChange: () => { if (queue.lost !== state.lostAudio) set({ lostAudio: queue.lost }) },
      })
      const sources = ([['me', mic], ['them', them?.stream]] as const).flatMap(([track, stream]) => {
        if (!stream) return []
        const meter = rmsSource(stream)
        release.push(() => meter.ctx.close())
        return [{ track, stream, meter }]
      })
      const build: Run['build'] = (seq0) => sources.map(({ track, stream, meter }) => createChunker({
        track, startedAt, now: Date.now, rms: meter.rms, newRecorder: () => (track === 'them' && overlayVisible ? pcmRec(meter) : mediaRec(stream)), // fast mode: wav straight from the AudioContext, no ffmpeg on the server
        silenceMs: () => fastSilenceMs, seq0: seq0[track],
        onChunk: (c) => queue.push(c), onError: () => set({ lostAudio: true }),
        every: (fn, ms) => { const t = setInterval(fn, ms); return () => clearInterval(t) },
        ...(track === 'them' ? { fast: () => overlayVisible } : {}),
      }))
      const chunkers = build({ me: 0, them: 0 })
      chunkers.forEach((c) => c.start())
      fastSilenceMs = sp?.fastSilenceMs ?? 700
      const prefs = { liveExpand: !!sp?.liveExpand, liveAnswers: !!sp?.liveAnswers }
      set({ prefs })
      exp = { notes: '', count: 0, at: Date.now() }
      const timers = [
        setInterval(() => { poll(meeting.id).catch(() => {}) }, 5000),
        setInterval(() => { if (state.prefs.liveExpand) void expand(true) }, EXPAND_EVERY_MS / 3),
        setInterval(() => { void live(meeting.id) }, LIVE_EVERY_MS),
      ]
      run = { meeting, chunkers, build, tracks: sources.map((x) => x.track), seq: { me: 0, them: 0 }, release, timers, queue }
      cancelStart = null
      set({ phase: 'recording', meeting, localStart: startedAt, notes: meeting.notes ?? '', segments: [], speakers: [], hints: [], expanded: meeting.expanded ?? '', expanding: false, paused: false, suggestions: [], liveNotes: [], liveBusy: false, hasThem: meeting.tracks.them !== 'none', lostAudio: false, dialog: null })
      host?.openBeside({ type: 'meeting', id: meeting.id, title: meeting.title }, meeting.agentId)
    } catch (e) {
      const stopped = closing
      await close() // tracks never outlive a failed start
      await freeAll() // and not a stopped one either: the microphone may have opened after the stop
      if (made) await api.meetingEnd(made).catch(() => {}) // left open, it would refuse the next meeting
      cancelStart = null
      set({ phase: 'idle', error: stopped ? null : errText(e) })
      if (!stopped) throw e
    }
  },

  /** Stop cutting audio; the last partial chunk is still sent. Streams stay open (the OS mic indicator stays on) so Resume is instant. */
  async pause(): Promise<void> {
    const r = run
    if (!r || state.phase !== 'recording' || state.paused || r.pausing) return
    const cs = r.chunkers
    r.chunkers = []
    r.pausing = Promise.allSettled(cs.map((c) => c.stop())).then(() => { cs.forEach((c, i) => { r.seq[r.tracks[i]!] = c.seq }) })
    await r.pausing
    if (run !== r || state.phase !== 'recording') return // stopped meanwhile: stop() reports it once the microphone is released
    set({ paused: true })
    void window.desktop.meetings?.setRecording('paused').catch(() => {})
  },
  resume() {
    const r = run
    if (!r || state.phase !== 'recording' || !state.paused) return
    r.chunkers = r.build(r.seq)
    delete r.pausing
    r.chunkers.forEach((c) => c.start())
    void window.desktop.meetings?.setRecording(true).catch(() => {})
    set({ paused: false })
  },

  /** Also ends a start in progress: resolves once its microphone is off. */
  async stop(): Promise<void> {
    if (cancelStart) return cancelStart()
    const r = run
    if (!r || state.phase !== 'recording') return
    set({ phase: 'processing' })
    r.timers.forEach(clearInterval)
    let cut = false
    const last = Promise.resolve(r.pausing) // a pause still flushing its last chunk
      .then(() => Promise.allSettled(r.chunkers.map((c) => c.stop()))).then(() => { cut = true })
    try {
      await Promise.race([last, sleep(LAST_AUDIO_MS)]) // an encoder that hangs must not keep the microphone on
    } finally {
      await Promise.allSettled(r.release.map((f) => f())) // every track, one place
      void window.desktop.meetings?.setRecording(false).catch(() => {})
    }
    try {
      await Promise.race([last.then(() => r.queue.flush()), sleep(15_000)])
      await flushNotes()
      if (!cut || r.queue.lost) set({ lostAudio: true })
      await api.meetingEnd(r.meeting.id, state.notes)
      run = null
      await waitForNotes(r.meeting)
    } catch (e) {
      run = null
      set({ ...idle, error: errText(e) })
    }
  },

  /** Local lookup for UI: is this the live meeting? */
  isLive: (id: string) => state.phase !== 'idle' && state.meeting?.id === id,
  /** #mock only: drop a canned state in. */
  _dev(p: Partial<RecState>) { set(p) },
}

/** Poll until the summary file exists (or the meeting failed), then show the notes view on the meeting page. */
async function waitForNotes(m: Meeting) {
  for (let i = 0; i < 150; i++) {
    const cur = await api.meeting(m.id).catch(() => null)
    if (cur) set({ meeting: cur })
    if (cur?.fileId) {
      set({ ...idle })
      host?.openBeside({ type: 'meeting', id: cur.id, title: cur.title }, cur.agentId) // the meeting page shows the notes view once the recorder is idle
      return
    }
    if (cur?.state === 'failed') { set({ ...idle, error: cur.error || 'Could not write the notes' }); return }
    await sleep(2000)
  }
  set({ ...idle, error: 'The notes are taking longer than expected. They will appear in the Library when ready.' })
}

export { audioInputs }
