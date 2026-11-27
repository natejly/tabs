// The meeting recorder: one singleton store (useSyncExternalStore-compatible) that runs a meeting end to end.
import type { Meeting, MeetingHint, MeetingSegment, MeetingSpeaker } from '@boathouse/protocol'
import { api, errText } from '../../../api'
import type { PanelItem } from '../../../lib/panel'
import { audioInputs, clientPlatform, micStream, resolveProvider, systemSources, type Pick, type Source } from './captureSlot'
import { createChunker, type Chunk, type Rec } from './chunker'
import { autosave } from '../../../lib/editing'
import { EXPAND_EVERY_MS, shouldExpand } from './expand'
import { createUploadQueue } from './uploadQueue'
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
  hasThem: boolean
  lostAudio: boolean
  error: string | null
  dialog: DialogInit | null
}
export interface StartOpts { /** The recording reminder was acknowledged (the dialog's "Got it"). */ consented: boolean; agentId?: string; title?: string; calendarEventId?: string; attendees?: string[]; providerPick: Pick; micDeviceId?: string; systemDeviceId?: string }
interface Host { openBeside(item: PanelItem, agentId?: string): void; closeTab(key: string): void }

const idle: RecState = { phase: 'idle', meeting: null, localStart: 0, notes: '', segments: [], speakers: [], hints: [], prefs: { liveExpand: false, liveAnswers: false }, expanded: '', expanding: false, hasThem: false, lostAudio: false, error: null, dialog: null }
let state = idle
const subs = new Set<() => void>()
const set = (p: Partial<RecState>) => { state = { ...state, ...p }; subs.forEach((f) => f()) }
let host: Host | null = null
let overlayVisible = false
let fastSilenceMs = 700 // meeting pref, read at start
/** The assist overlay is open: the `them` chunker cuts at pauses (chunker FAST_*). */
export const setOverlayVisible = (on: boolean) => { overlayVisible = on }

interface Run { meeting: Meeting; chunkers: ReturnType<typeof createChunker>[]; release: (() => unknown)[]; timers: ReturnType<typeof setInterval>[]; queue: ReturnType<typeof createUploadQueue<Chunk>> }
let run: Run | null = null
let exp = { notes: '', count: 0, at: 0 } // what the last expansion saw
// Latest text wins: a slow save cannot overwrite a newer one, and a failed save stays pending.
const notesSave = autosave(async (text) => {
  const id = run?.meeting.id
  if (!id) return
  await api.meetingNotes(id, text)
}, 800)

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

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

export const recorder = {
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f) } },
  getSnapshot: () => state,
  /** The app shell tells the recorder how to open panes (it lives outside React). */
  attach(h: Host) { host = h; return () => { if (host === h) host = null } },
  openDialog(init: DialogInit) { set({ dialog: init }) },
  closeDialog() { set({ dialog: null }) },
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
    const freeAll = () => Promise.allSettled(release.map((f) => f()))
    try {
      const setup = await api.meetingsSetup(clientPlatform())
      if (!setup.transcriber.ready) throw new Error(setup.transcriber.hint || 'Set up transcription in Settings (Voice)')
      const sck = await (window.desktop.meetings?.sck.available().catch(() => false) ?? false)
      const provider = resolveProvider(setup, o.providerPick, { sck, deviceChosen: !!o.systemDeviceId }, clientPlatform())
      const mic = await micStream(o.micDeviceId, { withSystem: provider !== 'mic' })
      release.push(() => mic.getTracks().forEach((t) => t.stop()))
      let them: Source | null = null
      if (provider !== 'mic') { them = await systemSources[provider](o.systemDeviceId, () => set({ lostAudio: true })); release.push(them.stop) }
      const meeting = await api.meetingStart({ agentId: o.agentId, title: o.title?.trim() || undefined, calendarEventId: o.calendarEventId, attendees: o.attendees, system: provider })

      const startedAt = Date.now()
      const queue = createUploadQueue<Chunk>({
        send: (c) => api.meetingChunk(meeting.id, c.track, c.seq, c.t0, c.blob, { fast: c.fast, end: c.end }),
        wait: sleep,
        onChange: () => { if (queue.lost !== state.lostAudio) set({ lostAudio: queue.lost }) },
      })
      const chunkers = ([['me', mic], ['them', them?.stream]] as const).flatMap(([track, stream]) => {
        if (!stream) return []
        const meter = rmsSource(stream)
        release.push(() => meter.ctx.close())
        return [createChunker({
          track, startedAt, now: Date.now, rms: meter.rms, newRecorder: () => (track === 'them' && overlayVisible ? pcmRec(meter) : mediaRec(stream)), // fast mode: wav straight from the AudioContext, no ffmpeg on the server
          silenceMs: () => fastSilenceMs,
          onChunk: (c) => queue.push(c), onError: () => set({ lostAudio: true }),
          every: (fn, ms) => { const t = setInterval(fn, ms); return () => clearInterval(t) },
          ...(track === 'them' ? { fast: () => overlayVisible } : {}),
        })]
      })
      chunkers.forEach((c) => c.start())
      const sp = await api.meetingPrefs().catch(() => null)
      fastSilenceMs = sp?.fastSilenceMs ?? 700
      const prefs = { liveExpand: !!sp?.liveExpand, liveAnswers: !!sp?.liveAnswers }
      set({ prefs })
      exp = { notes: '', count: 0, at: Date.now() }
      const timers = [
        setInterval(() => { poll(meeting.id).catch(() => {}) }, 5000),
        setInterval(() => { if (state.prefs.liveExpand) void expand(true) }, EXPAND_EVERY_MS / 3),
      ]
      run = { meeting, chunkers, release, timers, queue }
      void window.desktop.meetings?.setRecording(true).catch(() => {})
      set({ phase: 'recording', meeting, localStart: startedAt, notes: meeting.notes ?? '', segments: [], speakers: [], hints: [], expanded: meeting.expanded ?? '', expanding: false, hasThem: meeting.tracks.them !== 'none', lostAudio: false, dialog: null })
      host?.openBeside({ type: 'meeting', id: meeting.id, title: meeting.title }, meeting.agentId)
    } catch (e) {
      await freeAll() // tracks never outlive a failed start
      set({ phase: 'idle', error: errText(e) })
      throw e
    }
  },

  async stop(): Promise<void> {
    const r = run
    if (!r || state.phase !== 'recording') return
    set({ phase: 'processing' })
    r.timers.forEach(clearInterval)
    try {
      await Promise.allSettled(r.chunkers.map((c) => c.stop()))
    } finally {
      await Promise.allSettled(r.release.map((f) => f())) // every track, one place
      void window.desktop.meetings?.setRecording(false).catch(() => {})
    }
    try {
      await Promise.race([r.queue.flush(), sleep(15_000)])
      await flushNotes()
      if (r.queue.lost) set({ lostAudio: true })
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

/** Poll until the summary file exists (or the meeting failed), then open it beside chat in place of the meeting page. */
async function waitForNotes(m: Meeting) {
  for (let i = 0; i < 150; i++) {
    const cur = await api.meeting(m.id).catch(() => null)
    if (cur) set({ meeting: cur })
    if (cur?.fileId) {
      host?.closeTab(`meeting:${m.id}`)
      host?.openBeside({ type: 'file', id: cur.fileId, title: cur.title, kind: 'md' }, cur.agentId)
      set({ ...idle })
      return
    }
    if (cur?.state === 'failed') { set({ ...idle, error: cur.error || 'Could not write the notes' }); return }
    await sleep(2000)
  }
  set({ ...idle, error: 'The notes are taking longer than expected. They will appear in the Library when ready.' })
}

export { audioInputs }
