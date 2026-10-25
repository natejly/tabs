import { takeSpoken, type Entry } from '@boathouse/protocol'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, speakResponse, transcribe, voiceInfo, voiceLive, voiceTurn } from '../api'
import { on } from '../lib/bus'
import { micHint } from '../lib/micHint'
import { cleanForSpeech, pickEngine } from '../lib/speech'
import { closeAudioClock, createAudioClock, playSpeakStream, setSpeakGain, stopAudioClock } from '../lib/speaker'
import { dictationEngine } from '../lib/voiceRoute'
import { createBargeIn } from '../lib/talk/bargein'
import { createEarlyTurn, type EarlySpeak } from '../lib/talk/early'
import { createPipelineEngine } from '../lib/talk/engine'
import { dropLast, patchPanel, pushLine } from '../lib/talk/panel'
import { createSentenceChunker } from '../lib/talk/chunk'
import { holdFor, QUIET_MS } from '../lib/talk/endpoint'
import { hangUpAfterTurn } from '../lib/talk/endCall'
import { createFillerScheduler } from '../lib/talk/filler'
import { queueHandback } from '../lib/talk/handback'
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
import { statusLine } from '../lib/visibility'
import { useApp } from '../context'
import { showHelp } from '../lib/helpme'

const SAMPLE_RATE = 16000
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
  /** The mic is muted and spoken output is off. The call stays open. */
  muted: boolean
  mute(on: boolean): void
  /** Push to talk: true while fn or the mic button is held. */
  hold(on: boolean): void
}
const Ctx = createContext<TalkCtx>({ active: false, agentId: null, startedAt: 0, level: { current: 0 }, latency: null, start: async () => {}, end: () => {}, toggle: () => {}, muted: false, mute: () => {}, hold: () => {} })
export const useTalk = (): TalkCtx => useContext(Ctx)

/** One call: mic -> VAD -> transcribe -> send, and the Bot's reply -> sentences -> speech. Everything is decided by talkReduce. */
async function openCall(agentId: string, h: { level: { current: number }; held: { current: boolean }; tweaker: { current: boolean }; onLatency(l: TurnLatency): void; onEnd(reason: string): void; onPhase?(p: 'listening' | 'speaking' | 'thinking'): void; toast(t: string): void; help?(text: string): string | null }) {
  const settings = await window.desktop!.voice.getSettings()
  const info = await voiceInfo().catch(() => null)
  const pttMode = settings.handsFree === 'ptt'
  let outputOn = true
  // Read-aloud follows the saved speech engine. A whisper-only Mac is not an OpenAI key.
  const tts = pickEngine(settings, !!info?.transcriber.openaiReady)
  const readSettings = () => window.desktop!.voice.getSettings()
  const audioCache = new Map<string, Promise<Response>>()
  const loadAudio = (text: string, voice: string, wpm: number, signal: AbortSignal) => {
    const k = `${voice}|${wpm}|${text}`
    let p = audioCache.get(k)
    if (!p) { p = speakResponse(text, voice, signal, wpm); audioCache.set(k, p) }
    return p
  }
  const rate = SAMPLE_RATE
  const startedAt = Date.now()
  // The Bot's newest entry now: only entries after it count as this call's replies (server seq, not clocks).
  const floorSeq = Math.max(0, ...(await api.transcript(agentId, undefined, 5)).entries.map((e) => e.seq))
  // echoCancellation subtracts page playback (OpenAI) once it settles. Local `say` is outside this graph, so barge-in also ignores the start of each playback.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  let ac: AudioContext
  try { ac = new AudioContext({ sampleRate: rate }) } catch (e) { stream.getTracks().forEach((t) => t.stop()); throw e }
  const clock = createAudioClock()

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
  const out = ac.createGain()
  out.connect(ac.destination)
  const filler = createFillerScheduler({ after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) }, say: (t) => { if (!state.pending.length) queue.enqueue(t) } })
  const barge = createBargeIn({
    level: DEFAULT_TALK_CFG.bargeLevel,
    duck: () => { out.gain.value = DUCK_VOLUME; setSpeakGain(outputOn ? DUCK_VOLUME : 0) },
    restore: () => { out.gain.value = 1; setSpeakGain(outputOn ? 1 : 0) },
    cut: () => { bargeCut = true; dispatch({ type: 'speechStart', level: DEFAULT_TALK_CFG.bargeLevel, ttsPlaying: true }) },
  })
  let gen = 0
  let turnStop = new AbortController()
  let ready: EarlySpeak | null = null
  const early = createEarlyTurn((text, signal, onDelta) => voiceTurn(agentId, text, onDelta, signal))
  const sttPick = dictationEngine(settings.stt, !!info?.transcriber.openaiReady, !!info?.local.ready)
  const pipeline = createPipelineEngine({
    say: async (text, signal) => {
      if (!outputOn) return
      const s = await readSettings()
      if (pickEngine(s, !!info?.transcriber.openaiReady) === 'local') await window.desktop!.voice.say(text)
      else await playSpeakStream(text, s.openaiVoice, signal, { wpm: s.speechWpm, clock, pending: loadAudio(text, s.openaiVoice, s.speechWpm, signal) })
    },
    stop: () => { if (clock) stopAudioClock(clock); void window.desktop!.voice.stopSaying() },
  })
  const engine = pipeline
  const stt = createTurnStt({
    onText: (t, kind) => { if (kind === 'spec') early.note(t) },
    run: (pcm, kind) => transcribe(wavBlob(pcm, SAMPLE_RATE), { fast: true, partial: kind === 'partial', spec: kind === 'spec', ...(sttPick ? { engine: sttPick } : {}), ...(kind === 'final' ? {} : { signal: sttAbort.signal }) }).then((t) => t.trim()),
  })

  const queue = createSpeechQueue({
    speak: async (text, signal) => {
      const abort = () => engine.interrupt()
      signal.addEventListener('abort', abort)
      try { if (outputOn) await engine.speak(text) } finally { signal.removeEventListener('abort', abort) }
      if (!signal.aborted && replyLines.delete(text)) played.push(text) // played to the end (a cut chunk is not counted as heard)
    },
    prefetch: (text, signal) => readSettings().then((s) => { if (pickEngine(s, !!info?.transcriber.openaiReady) === 'openai') return loadAudio(text, s.openaiVoice, s.speechWpm, signal) }).catch(() => {}),
    onState: (playing) => { if (playing) { filler.audio(); if (tts === 'local' || tts === 'openai') barge.playbackStarted(); markLat('audio'); h.onPhase?.('speaking') } else { barge.playbackStopped(); h.onPhase?.('listening') }; dispatch({ type: 'tts', playing }); if (!playing) flushBack() },
    onError: () => {},
  })

  const teardown = () => {
    if (ended) return
    ended = true
    clearInterval(ticker); filler.audio(); stt.stop(); sttAbort.abort()
    window.removeEventListener('beforeunload', hardStop)
    proc.onaudioprocess = null
    engine.stop()
    try { proc.disconnect(); src.disconnect() } catch { /* already disconnected */ }
    stream.getTracks().forEach((t) => t.stop())
    void ac.close().catch(() => {})
    queue.stop(); closeAudioClock(clock); void window.desktop!.voice.stopSaying()
    h.level.current = 0
    h.onEnd(reasonOf)
  }
  let reasonOf = 'ended'
  const hardStop = () => teardown()

  function run(a: TalkAction) {
    switch (a.type) {
      case 'stopSpeech': {
        gen++
        muteReply = true
        ready?.stop(); ready = null; early.stop()
        turnStop.abort(); turnStop = new AbortController()
        if (queue.speaking || replyLines.size) cutOff = played.join(' ')
        replyLines.clear(); filler.audio(); barge.playbackStopped(); chunker.flush(); raw = sent = spoken = ''
        queue.stop(); engine.interrupt()
        break
      }
      case 'interrupt': api.interrupt(agentId).catch(() => {}); break
      case 'send': {
        const hit = ready
        ready = null
        const my = ++gen
        muteReply = false; cutOff = null; played.length = 0; raw = sent = spoken = ''; chunker.flush(); filler.turnSent(); h.onPhase?.('thinking')
        const signal = turnStop.signal
        const done = (r: { handoff: boolean; end?: boolean }) => {
          if (my !== gen) return
          speakDelta('', true)
          if (hangUpAfterTurn(r, a.text)) {
            void queue.idle().then(() => { if (my === gen) dispatch({ type: 'end', reason: 'goodbye' }) })
            return
          }
          const wait = statusLine('Working on it in the main chat', h.tweaker.current)
          if (r.handoff && wait) pushLine('status', wait)
        }
        const fail = (e: unknown) => {
          if (my !== gen || signal.aborted) return
          h.toast(e instanceof Error ? e.message : 'Could not send')
          dispatch({ type: 'botBusy', busy: false })
        }
        const onDelta = (d: string) => { if (my !== gen) return; markLat('token'); speakDelta(d, false) }
        if (hit) hit.speak(onDelta).then(done).catch(fail)
        else voiceTurn(agentId, a.text, onDelta, signal).then(done).catch(fail)
        break
      }
      case 'say': queue.enqueue(a.text); break
      case 'end': reasonOf = a.reason; void Promise.race([queue.idle(), new Promise((r) => setTimeout(r, 4000))]).then(teardown); break
    }
  }
  function dispatch(e: TalkEvent) {
    if (ended) return
    if (e.type === 'utterance') {
      const line = h.help?.(e.text)
      if (line) { ready?.stop(); ready = null; early.stop(); queue.enqueue(line); return }
    }
    const r = talkReduce(state, e)
    state = r.state
    r.actions.forEach(run)
  }

  let spoken = ''
  let raw = ''
  let sent = ''
  let working = false
  let ownerSpeaking = false
  let heldBack: string[] = []
  const backGate = () => ({ speaking: ownerSpeaking, busy: state.busy, playing: queue.speaking || state.ttsPlaying })
  const speakHeard = (t: string) => {
    if (outputOn) { replyLines.add(t); queue.enqueue(t) }
    pushLine('assistant', t)
  }
  const flushBack = () => {
    const q = queueHandback(backGate(), heldBack, '')
    heldBack = q.held
    for (const s of q.say) speakHeard(s)
  }
  const speakDelta = (delta: string, final: boolean) => {
    if (muteReply) { if (final) { chunker.flush(); raw = sent = spoken = '' }; return }
    raw += delta
    const allow = takeSpoken(raw)
    const extra = allow.startsWith(sent) ? allow.slice(sent.length) : ''
    sent = allow
    const say = (s: string) => { filler.audio(); replyLines.add(s); spoken += (spoken ? ' ' : '') + s; queue.enqueue(s) }
    for (const s of chunker.push(extra)) say(s)
    if (final) {
      for (const s of chunker.flush()) say(s)
      if (spoken) pushLine('assistant', spoken)
      raw = sent = spoken = ''
      working = false
    }
  }

  const seg = createSegmenter({
    sampleRate: rate,
    // Adaptive end of turn: a short quiet starts a speculative transcript, then the hold depends on what was said (endpoint.ts).
    quietMs: QUIET_MS, progressMs: 800, silenceMs: ({ tailDrop }) => holdFor({ text: stt.text, maxMs: settings.vadSilenceMs, tailDrop }),
    onLevel: (l) => { lastLevel = l; h.level.current = l; barge.frame(l, (FRAME * 1000) / SAMPLE_RATE) },
    onSpeechStart: () => {
      bargeCut = false
      echo = state.ttsPlaying && lastLevel < DEFAULT_TALK_CFG.bargeLevel
      if (!echo) ownerSpeaking = true
      if (!state.ttsPlaying) dispatch({ type: 'speechStart', level: lastLevel, ttsPlaying: false })
    },
    onResume: () => early.stop(),
    onProgress: (pcm) => { if (!echo || bargeCut) stt.progress(pcm) },
    onQuiet: (pcm) => { if (!echo || bargeCut) stt.quiet(pcm) },
    onUtterance: (pcm, _ms, info) => {
      if (echo && !bargeCut) { stt.reset(); return }
      lat.speechEnded(info.endedAgoMs)
      chain = chain.then(async () => {
        const text = (await stt.final(pcm, info.quietLen)).trim()
        if (!text) { ownerSpeaking = false; early.stop(); flushBack(); return }
        pipeline.heard(text)
        markLat('transcript')
        pushLine('user', text)
        ownerSpeaking = false
        ready = early.take(text)
        working = false
        h.onPhase?.('thinking')
        dispatch({ type: 'utterance', text })
        flushBack()
      }).catch((e) => h.toast(e instanceof Error ? e.message : 'Could not transcribe'))
    },
    onDiscard: () => { ownerSpeaking = false; stt.reset(); flushBack() },
  })
  let chain: Promise<unknown> = Promise.resolve()

  const src = ac.createMediaStreamSource(stream)
  // ponytail: ScriptProcessor is deprecated but needs no worklet file under the CSP; swap to AudioWorklet if removed
  const proc = ac.createScriptProcessor(FRAME, 1, 1)
  proc.onaudioprocess = (ev) => {
    const f = new Float32Array(ev.inputBuffer.getChannelData(0))
    seg.push(pttMode && !h.held.current ? new Float32Array(f.length) : f)
  }
  src.connect(proc); proc.connect(ac.destination)
  const ticker = setInterval(() => dispatch({ type: 'tick', nowMs: Date.now() }), 250)
  window.addEventListener('beforeunload', hardStop)

  return {
    startedAt,
    listen: pttMode ? 'ptt' as const : 'always' as const,
    mute: (on: boolean) => {
      outputOn = !on
      stream.getAudioTracks().forEach((t) => { t.enabled = !on })
      if (on) { engine.interrupt(); void window.desktop!.voice.stopSaying() }
    },
    end: (reason: string) => dispatch({ type: 'end', reason }),
    /** Immediate teardown (window closed, provider unmounted): no farewell, the mic goes now. */
    close: (reason: string) => { reasonOf = reason; teardown() },
    feed(e: Entry) {
      const r = adapter.feed(e)
      for (const ev of r.events) {
        if (ev.type === 'toolStart') {
          filler.toolStarted(ev.name, ev.input)
          if (!working) {
            working = true
            const wait = statusLine('Working on it in the main chat', h.tweaker.current)
            if (wait) pushLine('status', wait)
          }
        }
        else if (ev.type === 'approvalPending') filler.audio()
        dispatch(ev)
      }
      if (r.retract) { chunker.flush(); spoken = ''; replyLines.clear(); queue.stop(); dropLast('assistant') }
    },
    /** A finished handoff or a live-call update. Spoken at a pause, never over the owner. */
    hear(text: string) {
      const t = cleanForSpeech(text)
      if (!t) return
      const q = queueHandback(backGate(), heldBack, t)
      heldBack = q.held
      for (const s of q.say) speakHeard(s)
    },
    busy: (busy: boolean) => { if (!busy) filler.audio(); dispatch({ type: 'botBusy', busy }); if (!busy) flushBack() },
  }
}
type Call = Awaited<ReturnType<typeof openCall>>

export function TalkProvider({ children, live = true }: { children: ReactNode; live?: boolean }) {
  const [call, setCall] = useState<{ agentId: string; startedAt: number } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const callRef = useRef<Call | null>(null)
  const opening = useRef(false)
  const level = useRef(0)
  const heldRef = useRef(false)
  const [muted, setMuted] = useState(false)
  const [latency, setLatency] = useState<TurnLatency | null>(null)
  const { agents, view, page, advancedMode } = useApp()
  const tweaker = useRef(advancedMode)
  tweaker.current = advancedMode
  const place = useRef({ view, page })
  place.current = { view, page }

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])

  const liveRef = useRef(live)
  liveRef.current = live
  const start = useCallback(async (agentId: string) => {
    if (!liveRef.current || callRef.current || opening.current) return
    const v = window.desktop?.voice
    if (!v) return setToast('Talk mode needs the Boathouse desktop app')
    opening.current = true
    try {
      let mic = await v.micStatus()
      const mockAudio = (window as unknown as { __voiceMockAudio?: boolean }).__voiceMockAudio
      if (mockAudio) mic = 'granted'
      else if (mic === 'not-determined' && (await v.askMic())) mic = 'granted'
      const info = await voiceInfo().catch(() => null)
      const hint = micHint({ dictation: info?.dictation ?? { available: true }, mic })
      if (hint && mic !== 'granted') return setToast(hint.text)
      if (info && !info.dictation.available) return setToast('Talk mode needs whisper.cpp or an OpenAI key. Set one up in Settings > Voice')
      const c = await openCall(agentId, {
        level, held: heldRef, tweaker, toast: setToast, onLatency: setLatency, onPhase: (p) => patchPanel({ phase: p }),
        onEnd: () => { voiceLive(agentId, false); callRef.current = null; setCall(null); setLatency(null); setMuted(false); patchPanel({ active: false, phase: 'listening', muted: false, lines: [] }) },
        help: (text) => showHelp(text, place.current),
      })
      patchPanel({ active: true, agentId, listen: c.listen, muted: false, phase: 'listening', lines: [] })
      voiceLive(agentId, true)
      callRef.current = c
      setCall({ agentId, startedAt: c.startedAt })
    } catch (e) {
      setToast(e instanceof Error && /denied|permission/i.test(e.message) ? 'Microphone is off for Boathouse' : "Couldn't start the call")
    } finally { opening.current = false }
  }, [])
  const end = useCallback((reason = 'owner') => {
    if (callRef.current) callRef.current.end(reason)
    else patchPanel({ active: false, phase: 'listening', muted: false, lines: [] })
  }, [])
  const mutedRef = useRef(false)
  mutedRef.current = muted
  const mute = useCallback((on: boolean) => { callRef.current?.mute(on); setMuted(on); patchPanel({ muted: on }) }, [])
  const hold = useCallback((on: boolean) => { heldRef.current = on }, [])
  const toggle = useCallback((id: string) => { if (callRef.current) end(); else void start(id) }, [start, end])

  useEffect(() => { if (!live) end('disabled') }, [live, end])
  // The call shows in the dock for as long as it is open.
  const name = agents.find((a) => a.id === call?.agentId)?.name ?? 'your Bot'
  const startedAt = call?.startedAt ?? 0
  const open = !!call
  useEffect(() => {
    if (!live || !open) return
    let dead = false
    void import('../pages/SettingsVoice').then(({ VoiceSection }) => {
      if (dead) return
      registerSession({
        id: 'talk', plugin: 'voice', icon: 'speaker', tone: 'live', label: `Talking with ${name}`, status: '', controls: [],
        Detail: TalkDetail, Settings: VoiceSection,
      })
    })
    return () => { dead = true; clearSession('talk') }
  }, [live, open])
  useEffect(() => {
    if (!live || !open) return
    updateSession('talk', {
      label: `Talking with ${name}`,
      status: (now) => formatElapsed(now - startedAt) + (muted ? ' · muted' : ''),
      controls: [
        { id: 'mute', label: muted ? 'Unmute' : 'Mute', pressed: muted, run: () => mute(!muted) },
        { id: 'end', label: 'End', danger: true, run: () => end('owner') },
      ],
    })
  }, [live, open, name, startedAt, muted, mute, end])

  // #mock only: the screenshot hook shows the in-call dock icon without a mic
  useEffect(() => {
    if (!isMock()) return
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { kind?: string; agentId?: string } | undefined
      level.current = 0.06
      if (!liveRef.current) return
      setCall(d?.kind === 'talk' ? { agentId: d.agentId ?? '', startedAt: Date.now() - 192_000 } : null)
    }
    window.addEventListener('mock-voice', h)
    return () => window.removeEventListener('mock-voice', h)
  }, [])
  // The mic never outlives the window: closing it to the tray, or unmounting the provider, ends the call at once.
  useEffect(() => window.desktop?.onWindowHidden?.(() => callRef.current?.close('window')), [])
  useEffect(() => () => callRef.current?.close('unmount'), [])
  useEffect(() => on('talk:toggle', (d) => { if (liveRef.current && typeof d === 'string') toggle(d) }), [toggle])
  useEffect(() => {
    if (!call) return
    return window.desktop?.voice.onPtt?.((phase) => hold(phase === 'down'))
  }, [call, hold])
  useEffect(() => {
    if (!live) return
    return window.desktop?.voice.overlay?.onCommand((cmd) => {
      if (cmd === 'mute') mute(!mutedRef.current)
      if (cmd === 'end') end('owner')
      if (cmd === 'settings') window.dispatchEvent(new Event('voice-live-settings'))
    }) ?? (() => {})
  }, [live, mute, end])
  useEffect(() => {
    if (!call) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') end('esc') }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [call, end])

  const value = useMemo<TalkCtx>(() => ({ active: !!call, agentId: call?.agentId ?? null, startedAt: call?.startedAt ?? 0, level, latency, start, end, toggle, muted, mute, hold }), [call, latency, muted, mute, hold, start, end, toggle])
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
      if (m.channel === 'voice' && m.data.agentId === agentId) callRef.current?.hear(m.data.text)
      else if (m.channel === 'entry') callRef.current?.feed(m.data)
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
