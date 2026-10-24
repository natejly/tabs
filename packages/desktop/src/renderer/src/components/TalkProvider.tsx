import type { Entry } from '@boathouse/protocol'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, getConnection, transcribe, voiceInfo } from '../api'
import { on } from '../lib/bus'
import { micHint } from '../lib/micHint'
import { recordOwnSend } from '../lib/ownSend'
import { bearerProtocol, wsUrl } from '../lib/screen'
import { cleanForSpeech, pickEngine } from '../lib/speech'
import { playSpeakStream, setSpeakGain } from '../lib/speaker'
import { dictationEngine, markTurn } from '../lib/voiceRoute'
import { createBargeIn } from '../lib/talk/bargein'
import { createPipelineEngine, createSpeechToSpeechEngine, resolveHandsFree, selectHandsFree } from '../lib/talk/engine'
import { createSentenceChunker } from '../lib/talk/chunk'
import { holdFor, QUIET_MS } from '../lib/talk/endpoint'
import { createFillerScheduler } from '../lib/talk/filler'
import { createLatencyTracker, type TurnLatency } from '../lib/talk/latency'
import { createTalkState, talkReduce, DEFAULT_TALK_CFG, type TalkAction, type TalkEvent } from '../lib/talk/machine'
import { createSpeechQueue } from '../lib/talk/queue'
import { createReplyAdapter } from '../lib/talk/replies'
import { createTurnStt } from '../lib/talk/stt'
import { createSegmenter } from '../lib/talk/vad'
import { wavBlob } from '../lib/talk/wav'
import { isMock } from '../lib/mock'
import { useEvents } from '../useEvents'
import { clearSession, registerSession, updateSession } from '../lib/dock'
import { fmtLatency } from '../lib/talk/latency'
import { formatElapsed } from '../lib/talk/pill'
import { useApp } from '../context'
import { showHelp } from '../lib/helpme'

const SAMPLE_RATE = 16000
const RT_RATE = 24000 // OpenAI Realtime pcm16, both ways
const FRAME = 1024 // mic frames of 64 ms: barge-in reacts within one
const DUCK_VOLUME = 0.12

export interface TalkCtx {
  active: boolean
  agentId: string | null
  startedAt: number
  /** Live mic level (RMS), read from a rAF loop so it does not re-render the tree. */
  level: { current: number }
  /** The last spoken turn's timings (the Tweaker mode HUD). */
  latency: TurnLatency | null
  start(agentId: string): Promise<void>
  end(reason?: string): void
  toggle(agentId: string): void
  /** The mic is muted: the call stays open but nothing is heard. */
  muted: boolean
  mute(on: boolean): void
}
const Ctx = createContext<TalkCtx>({ active: false, agentId: null, startedAt: 0, level: { current: 0 }, latency: null, start: async () => {}, end: () => {}, toggle: () => {}, muted: false, mute: () => {} })
export const useTalk = (): TalkCtx => useContext(Ctx)

/** One call: mic -> VAD -> transcribe -> send, and the Bot's reply -> sentences -> speech. Everything is decided by talkReduce. */
async function openCall(agentId: string, h: { level: { current: number }; onLatency(l: TurnLatency): void; onEnd(reason: string): void; toast(t: string): void; help?(text: string): string | null }) {
  const settings = await window.desktop!.voice.getSettings()
  const info = await voiceInfo().catch(() => null)
  const hasKey = !!info?.realtime.available
  const mode = resolveHandsFree(settings.handsFree, hasKey)
  const s2s = mode === 's2s'
  // Pipeline TTS follows the saved speech engine. A whisper-only Mac is not an OpenAI key.
  const tts = pickEngine(settings, !!info?.transcriber.openaiReady)
  const rate = s2s ? RT_RATE : SAMPLE_RATE
  const startedAt = Date.now()
  // The Bot's newest entry now: only entries after it count as this call's replies (server seq, not clocks).
  const floorSeq = Math.max(0, ...(await api.transcript(agentId, undefined, 5)).entries.map((e) => e.seq))
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  let ac: AudioContext
  try { ac = new AudioContext({ sampleRate: rate }) } catch (e) { stream.getTracks().forEach((t) => t.stop()); throw e }

  let state = createTalkState(startedAt)
  let ended = false
  let muteReply = false // after a barge-in the rest of the old reply stays silent until the next send
  let echo = false // the current utterance began while our own TTS played, below barge level
  let bargeCut = false // ...unless it then lasted: that is the owner talking over us
  let lastLevel = 0
  const adapter = createReplyAdapter(agentId, floorSeq)
  const chunker = createSentenceChunker({ clean: cleanForSpeech })

  const lat = createLatencyTracker()
  const markLat = (m: Parameters<typeof lat.mark>[0]) => { const l = lat.mark(m); if (l) h.onLatency(l) }
  // Spoken lines that are the reply, and which of them finished playing: what the owner actually heard if they cut in (told to the Bot on the next send).
  const replyLines = new Set<string>(), played: string[] = []
  let cutOff: string | null = null
  const sttAbort = new AbortController() // partials and speculative transcripts stop with the call; a final never rides this signal
  // Never a filler while an approval waits: that has its own line.
  const filler = createFillerScheduler({ after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) }, say: (t) => { if (!state.pending.length) queue.enqueue(t) } })
  const barge = createBargeIn({
    level: DEFAULT_TALK_CFG.bargeLevel,
    duck: () => { out.gain.value = DUCK_VOLUME; setSpeakGain(DUCK_VOLUME) },
    restore: () => { out.gain.value = 1; setSpeakGain(1) },
    cut: () => { bargeCut = true; dispatch({ type: 'speechStart', level: DEFAULT_TALK_CFG.bargeLevel, ttsPlaying: true }) },
  })

  // Realtime speech output: 24 kHz deltas scheduled back to back on the call's AudioContext.
  const out = ac.createGain()
  out.connect(ac.destination)
  const sources = new Set<AudioBufferSourceNode>()
  let playhead = 0, fresh = false
  const stopBuffers = () => { sources.forEach((s) => { s.onended = null; try { s.stop() } catch { /* not started */ } }); sources.clear(); playhead = 0 }
  let ws: WebSocket | null = null
  const speech = createSpeechToSpeechEngine({
    send: (j) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(j)) },
    onSpeechStart: () => {
      if (state.ttsPlaying) { bargeCut = true; dispatch({ type: 'speechStart', level: DEFAULT_TALK_CFG.bargeLevel, ttsPlaying: true }) }
      else dispatch({ type: 'speechStart', level: lastLevel, ttsPlaying: false })
    },
    onAudio: (pcm) => {
      if (fresh) { fresh = false; barge.playbackStarted(); filler.audio() }
      const b = ac.createBuffer(1, pcm.length, RT_RATE)
      b.getChannelData(0).set(pcm)
      const s = ac.createBufferSource()
      s.buffer = b; s.connect(out)
      playhead = Math.max(playhead, ac.currentTime + 0.05)
      s.start(playhead); playhead += b.duration
      sources.add(s); s.onended = () => sources.delete(s)
    },
    // The Realtime tool call is not run here. sendPrompt is the Bot's turn, and loop.ts escalates if the fast model reaches for a tool.
    handoff: (text) => { markLat('transcript'); dispatch({ type: 'utterance', text }) },
    onError: (m, fatal) => { h.toast(m); if (fatal) { reasonOf = 'error'; teardown() } },
    stopAudio: () => stopBuffers(),
    open: async () => {
      const conn = await getConnection()
      const q = new URLSearchParams({ voice: settings.openaiVoice, silence: String(settings.vadSilenceMs), mode: 's2s', agent: agentId })
      const sock = new WebSocket(wsUrl(conn.url, `/api/voice/realtime?${q}`), [bearerProtocol(conn.token)])
      ws = sock
      await new Promise<void>((res, rej) => { sock.onopen = () => res(); sock.onerror = () => rej(new Error('Could not reach the voice relay')) })
      sock.onmessage = (m) => { try { speech.handle(JSON.parse(String(m.data))) } catch { /* not JSON */ } }
      sock.onclose = () => { if (!ended) { h.toast('Voice connection lost'); reasonOf = 'error'; teardown() } }
    },
    close: () => ws?.close(),
  })
  speech.onTranscript((text, who) => { if (who === 'user') markLat('transcript') })
  const sttPick = dictationEngine(settings.stt, !!info?.transcriber.openaiReady, !!info?.local.ready)
  const pipeline = createPipelineEngine({
    say: async (text, signal) => {
      if (tts === 'local') await window.desktop!.voice.say(text)
      else await playSpeakStream(text, settings.openaiVoice, signal)
    },
    stop: () => { void window.desktop!.voice.stopSaying() },
  })
  const engine = selectHandsFree(mode, { s2s: () => speech, pipeline: () => pipeline })
  const stt = createTurnStt({ run: (pcm, kind) => transcribe(wavBlob(pcm, SAMPLE_RATE), { fast: true, partial: kind === 'partial', spec: kind === 'spec', ...(sttPick ? { engine: sttPick } : {}), ...(kind === 'final' ? {} : { signal: sttAbort.signal }) }).then((t) => t.trim()) })

  const queue = createSpeechQueue({
    speak: async (text, signal) => {
      const abort = () => engine.interrupt()
      signal.addEventListener('abort', abort)
      try {
        if (s2s) fresh = true
        await engine.speak(text)
        // response.done comes when generation ends; speech-to-speech audio plays on until the playhead passes
        if (s2s && !signal.aborted) await new Promise<void>((r) => { const t = setTimeout(r, Math.max(0, playhead - ac.currentTime) * 1000); signal.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) })
      } finally { signal.removeEventListener('abort', abort) }
      if (!signal.aborted && replyLines.delete(text)) played.push(text) // played to the end (a cut chunk is not counted as heard)
    },
    prefetch: undefined,
    onState: (playing) => { if (playing) { filler.audio(); if (!s2s && tts === 'local') barge.playbackStarted(); markLat('audio') } else barge.playbackStopped(); dispatch({ type: 'tts', playing }) },
    onError: () => {},
  })

  const teardown = () => {
    if (ended) return
    ended = true
    clearInterval(ticker); filler.audio(); stt.stop(); sttAbort.abort()
    window.removeEventListener('beforeunload', hardStop)
    proc.onaudioprocess = null
    stopBuffers(); engine.stop()
    try { proc.disconnect(); src.disconnect() } catch { /* already disconnected */ }
    stream.getTracks().forEach((t) => t.stop())
    void ac.close().catch(() => {})
    queue.stop(); void window.desktop!.voice.stopSaying()
    h.level.current = 0
    h.onEnd(reasonOf)
  }
  let reasonOf = 'ended'
  const hardStop = () => teardown()

  function run(a: TalkAction) {
    switch (a.type) {
      case 'stopSpeech': muteReply = true; if (queue.speaking || replyLines.size) cutOff = played.join(' '); replyLines.clear(); filler.audio(); barge.playbackStopped(); chunker.flush(); queue.stop(); engine.interrupt(); break
      case 'interrupt': api.interrupt(agentId).catch(() => {}); break
      case 'send':
        muteReply = false; recordOwnSend(agentId); markTurn(agentId, 'handsfree', a.text); filler.turnSent()
        { const heard = cutOff; cutOff = null; played.length = 0
        api.sendPrompt(agentId, a.text, undefined, undefined, undefined, undefined, undefined, { model: settings.voiceModel, ...(heard !== null ? { heard } : {}) }).catch((e) => { h.toast(e instanceof Error ? e.message : 'Could not send'); dispatch({ type: 'botBusy', busy: false }) }) }
        break
      case 'say': queue.enqueue(a.text); break
      case 'end': reasonOf = a.reason; void Promise.race([queue.idle(), new Promise((r) => setTimeout(r, 4000))]).then(teardown); break
    }
  }
  function dispatch(e: TalkEvent) {
    if (ended) return
    if (e.type === 'utterance') {
      const line = h.help?.(e.text)
      if (line) { queue.enqueue(line); return }
    }
    const r = talkReduce(state, e)
    state = r.state
    r.actions.forEach(run)
  }

  const speakDelta = (delta: string, final: boolean) => {
    if (muteReply) { if (final) chunker.flush(); return }
    const say = (s: string) => { filler.audio(); replyLines.add(s); queue.enqueue(s) }
    for (const s of chunker.push(delta)) say(s)
    if (final) for (const s of chunker.flush()) say(s)
  }

  const seg = s2s ? null : createSegmenter({
    sampleRate: rate,
    // Adaptive end of turn: a short quiet starts a speculative transcript, then the hold depends on what was said (endpoint.ts).
    quietMs: QUIET_MS, silenceMs: ({ tailDrop }) => holdFor({ text: stt.text, maxMs: settings.vadSilenceMs, tailDrop }),
    onLevel: (l) => { lastLevel = l; h.level.current = l; barge.frame(l, (FRAME * 1000) / SAMPLE_RATE) },
    onSpeechStart: () => {
      bargeCut = false
      echo = state.ttsPlaying && lastLevel < DEFAULT_TALK_CFG.bargeLevel
      if (!state.ttsPlaying) dispatch({ type: 'speechStart', level: lastLevel, ttsPlaying: false })
    },
    onProgress: (pcm) => { if (!echo || bargeCut) stt.progress(pcm) },
    onQuiet: (pcm) => { if (!echo || bargeCut) stt.quiet(pcm) },
    onUtterance: (pcm, _ms, info) => {
      if (echo && !bargeCut) { stt.reset(); return }
      lat.speechEnded(info.endedAgoMs)
      chain = chain.then(async () => {
        const text = (await stt.final(pcm, info.quietLen)).trim()
        if (text) { pipeline.heard(text); markLat('transcript'); dispatch({ type: 'utterance', text }) }
      }).catch((e) => h.toast(e instanceof Error ? e.message : 'Could not transcribe'))
    },
    onDiscard: () => stt.reset(),
  })
  let chain: Promise<unknown> = Promise.resolve()

  const src = ac.createMediaStreamSource(stream)
  // ponytail: ScriptProcessor is deprecated but needs no worklet file under the CSP; swap to AudioWorklet if removed
  const proc = ac.createScriptProcessor(FRAME, 1, 1)
  proc.onaudioprocess = (ev) => {
    const f = new Float32Array(ev.inputBuffer.getChannelData(0))
    if (seg) return seg.push(f)
    lastLevel = Math.sqrt(f.reduce((a, x) => a + x * x, 0) / f.length)
    h.level.current = lastLevel
    barge.frame(lastLevel, (FRAME * 1000) / rate)
    speech.appendAudio(f)
  }
  src.connect(proc); proc.connect(ac.destination)
  const ticker = setInterval(() => dispatch({ type: 'tick', nowMs: Date.now() }), 250)
  window.addEventListener('beforeunload', hardStop)
  if (s2s) {
    try { await engine.start() } catch (e) { teardown(); throw e }
  }

  return {
    startedAt,
    mute: (on: boolean) => stream.getAudioTracks().forEach((t) => { t.enabled = !on }),
    end: (reason: string) => dispatch({ type: 'end', reason }),
    /** Immediate teardown (window closed, provider unmounted): no farewell, the mic goes now. */
    close: (reason: string) => { reasonOf = reason; teardown() },
    feed(e: Entry) {
      const r = adapter.feed(e)
      for (const ev of r.events) {
        if (ev.type === 'toolStart') filler.toolStarted(ev.name, ev.input)
        else if (ev.type === 'botText') markLat('token')
        else if (ev.type === 'approvalPending') filler.audio()
        dispatch(ev)
      }
      if (r.delta || r.final) speakDelta(r.delta, r.final)
    },
    busy: (busy: boolean) => { if (!busy) filler.audio(); dispatch({ type: 'botBusy', busy }) },
  }
}
type Call = Awaited<ReturnType<typeof openCall>>

export function TalkProvider({ children }: { children: ReactNode }) {
  const [call, setCall] = useState<{ agentId: string; startedAt: number } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const callRef = useRef<Call | null>(null)
  const opening = useRef(false)
  const level = useRef(0)
  const [muted, setMuted] = useState(false)
  const [latency, setLatency] = useState<TurnLatency | null>(null)
  const { agents, view, page } = useApp()
  const place = useRef({ view, page })
  place.current = { view, page }

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])

  const start = useCallback(async (agentId: string) => {
    if (callRef.current || opening.current) return
    const v = window.desktop?.voice
    if (!v) return setToast('Talk mode needs the Boathouse desktop app')
    opening.current = true
    try {
      let mic = await v.micStatus()
      const mockAudio = (window as unknown as { __voiceMockAudio?: boolean }).__voiceMockAudio
      if (mockAudio) mic = 'granted'
      else if (mic === 'not-determined' && (await v.askMic())) mic = 'granted'
      const info = await voiceInfo().catch(() => null)
      const s2sOn = resolveHandsFree((await v.getSettings()).handsFree, !!info?.realtime.available) === 's2s' // speech-to-speech transcribes upstream: no dictation needed
      const hint = micHint({ dictation: s2sOn ? { available: true } : info?.dictation ?? { available: true }, mic })
      if (hint && mic !== 'granted') return setToast(hint.text)
      if (info && !s2sOn && !info.dictation.available) return setToast('Talk mode needs whisper.cpp or an OpenAI key. Set one up in Settings > Voice')
      const c = await openCall(agentId, { level, toast: setToast, onLatency: setLatency, onEnd: () => { callRef.current = null; setCall(null); setLatency(null); setMuted(false) }, help: (text) => showHelp(text, place.current) })
      callRef.current = c
      setCall({ agentId, startedAt: c.startedAt })
    } catch (e) {
      setToast(e instanceof Error && /denied|permission/i.test(e.message) ? 'Microphone is off for Boathouse' : "Couldn't start the call")
    } finally { opening.current = false }
  }, [])
  const end = useCallback((reason = 'owner') => callRef.current?.end(reason), [])
  const mute = useCallback((on: boolean) => { callRef.current?.mute(on); setMuted(on) }, [])
  const toggle = useCallback((id: string) => { if (callRef.current) end(); else void start(id) }, [start, end])

  // The call shows in the dock for as long as it is open.
  const name = agents.find((a) => a.id === call?.agentId)?.name ?? 'your Bot'
  const startedAt = call?.startedAt ?? 0
  const open = !!call
  useEffect(() => {
    if (!open) return
    let dead = false
    void import('../pages/SettingsVoice').then(({ VoiceSection }) => {
      if (dead) return
      registerSession({
        id: 'talk', plugin: 'voice', icon: 'speaker', tone: 'live', label: `Talking with ${name}`, status: '', controls: [],
        Detail: TalkDetail, Settings: VoiceSection,
      })
    })
    return () => { dead = true; clearSession('talk') }
  }, [open])
  useEffect(() => {
    if (!open) return
    updateSession('talk', {
      label: `Talking with ${name}`,
      status: (now) => formatElapsed(now - startedAt) + (muted ? ' · muted' : ''),
      controls: [
        { id: 'mute', label: muted ? 'Unmute' : 'Mute', pressed: muted, run: () => mute(!muted) },
        { id: 'end', label: 'End', danger: true, run: () => end('owner') },
      ],
    })
  }, [open, name, startedAt, muted, mute, end])

  // #mock only: the screenshot hook shows the in-call dock icon without a mic
  useEffect(() => {
    if (!isMock()) return
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { kind?: string; agentId?: string } | undefined
      level.current = 0.06
      setCall(d?.kind === 'talk' ? { agentId: d.agentId ?? '', startedAt: Date.now() - 192_000 } : null)
    }
    window.addEventListener('mock-voice', h)
    return () => window.removeEventListener('mock-voice', h)
  }, [])
  // The mic never outlives the window: closing it to the tray, or unmounting the provider, ends the call at once.
  useEffect(() => window.desktop?.onWindowHidden?.(() => callRef.current?.close('window')), [])
  useEffect(() => () => callRef.current?.close('unmount'), [])
  useEffect(() => on('talk:toggle', (d) => { if (typeof d === 'string') toggle(d) }), [toggle])
  useEffect(() => {
    if (!call) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') end('esc') }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [call, end])

  const value = useMemo<TalkCtx>(() => ({ active: !!call, agentId: call?.agentId ?? null, startedAt: call?.startedAt ?? 0, level, latency, start, end, toggle, muted, mute }), [call, latency, muted, mute, start, end, toggle])
  return (
    <Ctx.Provider value={value}>
      {children}
      {call && <TalkStream agentId={call.agentId} callRef={callRef} />}
      {toast && <div className="toast-region" role="status"><div className="toast">{toast}</div></div>}
    </Ctx.Provider>
  )
}

/** Subscribes to the call's Bot only while a call is open (the Bot keeps talking even if the owner views another). */
function TalkStream({ agentId, callRef }: { agentId: string; callRef: { current: Call | null } }) {
  useEvents({
    agentId,
    onMessage: (m) => {
      if (m.channel === 'entry') callRef.current?.feed(m.data)
      else if (m.channel === 'agent' && m.data.id === agentId) callRef.current?.busy(m.data.status !== 'idle')
    },
  }, [agentId])
  return null
}

/** Dock detail for the call: live mic level (a rAF loop, so no re-renders) and, in Tweaker mode, the last turn's latency. */
function TalkDetail() {
  const { level, latency } = useTalk()
  const { advancedMode } = useApp()
  const bar = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let raf = 0, smooth = 0
    const loop = () => {
      smooth = Math.max(level.current, smooth * 0.85)
      bar.current?.style.setProperty('--lvl', String(Math.min(1, smooth * 8)))
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => cancelAnimationFrame(raf)
  }, [level])
  return (
    <div className="row gap wrap">
      <span className="talk-level" ref={bar} aria-hidden="true"><i /></span>
      {advancedMode && latency && <span className="talk-lat hint" title="From the end of your speech to the transcript, the first word from the Bot, and the first sound">{fmtLatency(latency)}</span>}
    </div>
  )
}
