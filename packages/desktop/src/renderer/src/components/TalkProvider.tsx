import { takeSpoken, type Entry } from '@boathouse/protocol'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, getConnection, speakResponse, transcribe, voiceInfo, voiceLive, voiceTurn, errText } from '../api'
import { on } from '../lib/bus'
import { micHint } from '../lib/micHint'
import { cleanForSpeech, pickEngine } from '../lib/speech'
import { cloudWithLocalFallback } from '../lib/talk/cloudSpeech'
import { closeAudioClock, createAudioClock, playLocalSpeech, playSpeakStream, setSpeakGain, stopAudioClock } from '../lib/speaker'
import { dictationEngine } from '../lib/voiceRoute'
import { createBargeIn } from '../lib/talk/bargein'
import { createContinuation } from '../lib/talk/continuation'
import { createEarlyTurn, type EarlySpeak } from '../lib/talk/early'
import { createPipelineEngine } from '../lib/talk/engine'
import { dropLast, patchPanel, pushLine } from '../lib/talk/panel'
import { createSentenceChunker } from '../lib/talk/chunk'
import { holdFor, QUIET_MS } from '../lib/talk/endpoint'
import { hangUpAfterTurn } from '../lib/talk/endCall'
import { queueHandback } from '../lib/talk/handback'
import { createLatencyTracker, fmtLatency, type TurnLatency } from '../lib/talk/latency'
import { createTalkState, talkReduce, DEFAULT_TALK_CFG, type TalkAction, type TalkEvent } from '../lib/talk/machine'
import { createSpeechQueue } from '../lib/talk/queue'
import { createReplyAdapter } from '../lib/talk/replies'
import { createTurnStt } from '../lib/talk/stt'
import { createLiveStt, type LiveStt } from '../lib/talk/liveStt'
import { createAppleStt, type AppleStt } from '../lib/talk/appleStt'
import { liveRetryMs, pickTranscriber } from '../lib/talk/sttRoute'
import { bearerProtocol, wsUrl } from '../plugins/computer/screen'
import { createSegmenter } from '../lib/talk/vad'
import { wavBlob } from '../lib/talk/wav'
import { useEvents } from '../useEvents'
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
  start(agentId: string): Promise<void>
  end(reason?: string): void
  toggle(agentId: string): void
  /** The mic is muted and spoken output is off. The call stays open. */
  muted: boolean
  mute(on: boolean): void
  /** Push to talk: true while fn or the mic button is held. */
  hold(on: boolean): void
}
const Ctx = createContext<TalkCtx>({ active: false, agentId: null, startedAt: 0, level: { current: 0 }, start: async () => {}, end: () => {}, toggle: () => {}, muted: false, mute: () => {}, hold: () => {} })
export const useTalk = (): TalkCtx => useContext(Ctx)

/** One call: mic -> VAD -> transcribe -> send, and the Bot's reply -> sentences -> speech. Everything is decided by talkReduce. */
async function openCall(agentId: string, h: { level: { current: number }; held: { current: boolean }; dev: { current: boolean }; onLatency(l: TurnLatency): void; onEnd(reason: string): void; onPhase?(p: 'listening' | 'speaking' | 'thinking'): void; onCaption?(text: string): void; toast(t: string): void; help?(text: string): string | null }) {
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
  // echoCancellation subtracts page playback (OpenAI and local speech, both played through Web Audio here) once it settles; barge-in also ignores the start of each playback.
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
  const cont = createContinuation()
  const markLat = (m: Parameters<typeof lat.mark>[0], spec?: boolean) => { const l = lat.mark(m, spec); if (l) h.onLatency(l) }
  const logLat = (l: TurnLatency | null, note = '') => { if (l) console.info(`[voice] latency ${fmtLatency(l)}${note}`) }
  // Spoken lines that are the reply, and which of them finished playing: what the owner actually heard if they cut in (told to the Bot on the next send).
  const replyLines = new Set<string>(), played: string[] = []
  let cutOff: string | null = null
  const sttAbort = new AbortController() // partials and speculative transcripts stop with the call; a final never rides this signal
  const out = ac.createGain()
  out.connect(ac.destination)
  const barge = createBargeIn({
    level: DEFAULT_TALK_CFG.bargeLevel,
    duck: () => { out.gain.value = DUCK_VOLUME; setSpeakGain(outputOn ? DUCK_VOLUME : 0) },
    restore: () => { out.gain.value = 1; setSpeakGain(outputOn ? 1 : 0) },
    cut: () => { bargeCut = true; startTurnStt(); dispatch({ type: 'speechStart', level: DEFAULT_TALK_CFG.bargeLevel, ttsPlaying: true }) },
  })
  let gen = 0
  let turnStop = new AbortController()
  let ready: EarlySpeak | null = null
  const early = createEarlyTurn((text, signal, onDelta) => voiceTurn(agentId, text, onDelta, signal, cutOff !== null, settings.voiceModel))
  const sttPick = dictationEngine(settings.stt, !!info?.transcriber.openaiReady, !!info?.local.ready)
  const sayLocal = async (text: string, signal: AbortSignal) => { if (!(await playLocalSpeech(text, { signal, clock }))) await window.desktop!.voice.say(text) }
  // A failed cloud voice (502, 429, offline) speaks locally for the rest of the call.
  const cloudSay = cloudWithLocalFallback(
    (text, signal, s: Awaited<ReturnType<typeof readSettings>>) => playSpeakStream(text, s.openaiVoice, signal, { wpm: s.speechWpm, clock, pending: loadAudio(text, s.openaiVoice, s.speechWpm, signal) }),
    sayLocal)
  const pipeline = createPipelineEngine({
    say: async (text, signal) => {
      if (!outputOn) return
      const s = await readSettings()
      // Local speech plays in this page too, so echo cancellation can subtract it; `say` on the speakers is the fallback.
      if (pickEngine(s, !!info?.transcriber.openaiReady) === 'local') await sayLocal(text, signal)
      else await cloudSay(text, signal, s)
    },
    stop: () => { if (clock) stopAudioClock(clock); void window.desktop!.voice.stopSaying() },
  })
  const engine = pipeline
  // Call transcription: gpt-live-transcribe (live socket) or Apple on-device speech, per the Voice setting.
  // Each turn picks whichever is up (preferring the setting); a dropped socket reconnects in the background and
  // the next turn returns to it. With neither up, the turn uses the file path (gpt-transcribe).
  const transcriber = settings.transcriber ?? 'live'
  const vd = window.desktop!.voice
  let live: LiveStt | null = null
  let apple: AppleStt | null = null
  let turnStt: LiveStt | AppleStt | null = null
  let liveTries = 0
  let liveTimer: ReturnType<typeof setTimeout> | undefined
  const openApple = () => {
    if (apple || ended || !vd.appleSttOpen || !vd.appleSttSend || !vd.onAppleStt) return
    apple = createAppleStt({
      io: { open: () => vd.appleSttOpen!(), send: (k, p) => vd.appleSttSend!(k, p), close: () => vd.appleSttClose?.(), on: (cb) => vd.onAppleStt!(cb) },
      sampleRate: SAMPLE_RATE,
      onFailed: (why) => { console.info(`[voice] apple stt down: ${why}`); apple = null },
    })
  }
  const openLive = async () => {
    if (ended || !info?.transcriber.openaiReady) { openApple(); return }
    try {
      const conn = await getConnection()
      if (ended) return
      live = createLiveStt({
        open: () => new WebSocket(`${wsUrl(conn.url, '/api/voice/live/ws')}?agentId=${encodeURIComponent(agentId)}`, [bearerProtocol(conn.token)]) as unknown as import('../lib/talk/liveStt').LiveSock,
        sampleRate: SAMPLE_RATE,
        onFailed: (why) => {
          console.info(`[voice] live stt down: ${why}`)
          live = null
          openApple()
          if (!ended) liveTimer = setTimeout(() => { void openLive() }, liveRetryMs(liveTries++))
        },
      })
    } catch { live = null; openApple(); if (!ended) liveTimer = setTimeout(() => { void openLive() }, liveRetryMs(liveTries++)) }
  }
  if (transcriber === 'apple') openApple()
  void openLive()
  const pickTurnStt = () => {
    const t = pickTranscriber(transcriber, !!live?.up, !!apple?.up)
    return t === 'live' ? live : t === 'apple' ? apple : null
  }
  const startTurnStt = () => { if (!turnStt) turnStt = pickTurnStt(); turnStt?.start() }
  const discardTurnStt = () => { turnStt?.discard(); turnStt = null }
  const callLines: string[] = []
  const noteLine = (who: string, t: string) => { callLines.push(`${who}: ${t}`); if (callLines.length > 4) callLines.shift(); live?.context(callLines) }
  const fileRun = (pcm: Float32Array, kind: 'partial' | 'spec' | 'final') => transcribe(wavBlob(pcm, SAMPLE_RATE), { fast: true, partial: kind === 'partial', spec: kind === 'spec', ...(sttPick ? { engine: sttPick } : {}), ...(kind === 'final' ? {} : { signal: sttAbort.signal }) }).then((t) => t.trim())
  const stt = createTurnStt({
    onText: (t, kind) => { if (kind === 'spec') early.note(t) },
    run: (pcm, kind) => {
      const l = turnStt?.up ? turnStt : null
      if (!l) return fileRun(pcm, kind)
      // Live: partial and speculative guesses are the deltas so far (no extra requests); the final commits the turn.
      if (kind !== 'final') return Promise.resolve(l.text.trim())
      const t0 = performance.now()
      turnStt = null
      return l.commit().then((t) => { if (l === live) liveTries = 0; console.info(`[voice] ${l === live ? 'live' : 'apple'} stt final in ${Math.round(performance.now() - t0)} ms`); return t }, () => fileRun(pcm, 'final'))
    },
  })

  const queue = createSpeechQueue({
    speak: async (text, signal) => {
      const abort = () => engine.interrupt()
      h.onCaption?.(text) // the sentence being spoken, for the call screen and the notch
      signal.addEventListener('abort', abort)
      try { if (outputOn) await engine.speak(text) } finally { signal.removeEventListener('abort', abort) }
      if (!signal.aborted && replyLines.delete(text)) played.push(text) // played to the end (a cut chunk is not counted as heard)
    },
    prefetch: (text, signal) => readSettings().then((s) => { if (pickEngine(s, !!info?.transcriber.openaiReady) === 'openai') return loadAudio(text, s.openaiVoice, s.speechWpm, signal) }).catch(() => {}),
    onState: (playing) => { if (playing) { if (tts === 'local' || tts === 'openai') barge.playbackStarted(); markLat('audio'); logLat(lat.report()); cont.settled(); h.onPhase?.('speaking') } else { barge.playbackStopped(); h.onPhase?.('listening'); h.onCaption?.('') }; dispatch({ type: 'tts', playing }); if (!playing) flushBack() },
    onError: () => {},
  })

  const teardown = () => {
    logLat(lat.report(), ' (no audio)')
    if (ended) return
    ended = true
    clearInterval(ticker); stt.stop(); sttAbort.abort(); live?.close(); live = null; apple?.close(); apple = null; turnStt = null; clearTimeout(liveTimer)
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
        replyLines.clear(); barge.playbackStopped(); chunker.flush(); raw = sent = spoken = ''
        queue.stop(); engine.interrupt()
        break
      }
      case 'interrupt': api.interrupt(agentId).catch(() => {}); break
      case 'send': {
        const hit = ready
        const barged = cutOff !== null
        ready = null
        const my = ++gen
        muteReply = false; cutOff = null; played.length = 0; raw = sent = spoken = ''; chunker.flush(); h.onPhase?.('thinking')
        const signal = turnStop.signal
        let heardAny = false
        const done = (r: { handoff: boolean; end?: boolean }) => {
          if (my !== gen) return
          speakDelta('', true)
          // Nothing said, or the task already went to the main chat (handoff) or the call is ending: a merge would re-send it.
          if (lat.current.toFirstChunk === undefined || r.handoff || r.end) cont.settled()
          if (hangUpAfterTurn(r, a.text)) {
            void queue.idle().then(() => { if (my === gen) dispatch({ type: 'end', reason: 'goodbye' }) })
            return
          }
          if (r.handoff && !heardAny && !muteReply) speakHeard("On it, I'll do that in the main chat.") // older server or silent handoff: never status-line only
          const wait = statusLine('Working on it in the main chat', h.dev.current)
          if (r.handoff && wait) pushLine('status', wait)
        }
        const fail = (e: unknown) => {
          if (my !== gen || signal.aborted) return
          cont.settled()
          h.toast(errText(e))
          dispatch({ type: 'botBusy', busy: false })
        }
        const onDelta = (d: string) => { if (my !== gen) return; if (d.trim()) heardAny = true; markLat('token'); speakDelta(d, false) }
        markLat('sent', !!hit); cont.sent(a.text)
        if (hit) hit.speak(onDelta).then(done).catch(fail)
        else voiceTurn(agentId, a.text, onDelta, signal, barged, settings.voiceModel).then(done).catch(fail)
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
    let extra = allow.startsWith(sent) ? allow.slice(sent.length) : ''
    if (extra && /\s$/.test(raw)) extra += ' ' // takeSpoken drops trailing space; "Sure, checking that. " must close now
    sent = allow
    const say = (s: string) => { markLat('chunk'); replyLines.add(s); spoken += (spoken ? ' ' : '') + s; queue.enqueue(s) }
    for (const s of chunker.push(extra)) say(s)
    if (final) {
      for (const s of chunker.flush()) say(s)
      if (spoken) { pushLine('assistant', spoken); noteLine('Assistant', spoken) }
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
      if (!echo) {
        // Owner resumed before any reply audio: the sent text was half a thought. Drop that turn; the next utterance carries it.
        if (cont.speech()) {
          gen++; muteReply = true
          ready?.stop(); ready = null; early.stop()
          turnStop.abort(); turnStop = new AbortController()
          replyLines.clear(); chunker.flush(); raw = sent = spoken = ''
          queue.stop(); dispatch({ type: 'botBusy', busy: false }); h.onPhase?.('listening')
        }
        startTurnStt()
      }
      if (!state.ttsPlaying) dispatch({ type: 'speechStart', level: lastLevel, ttsPlaying: false })
    },
    onResume: () => early.stop(),
    onProgress: (pcm) => { if (!echo || bargeCut) stt.progress(pcm) },
    onQuiet: (pcm) => { if (!echo || bargeCut) stt.quiet(pcm) },
    onUtterance: (pcm, _ms, info) => {
      if (echo && !bargeCut) { stt.reset(); discardTurnStt(); return }
      logLat(lat.speechEnded(info.endedAgoMs), ' (no audio)')
      markLat('endpoint')
      chain = chain.then(async () => {
        // With live STT the speculative text is only partial deltas, so never reuse it as the final.
        const text = cont.merge(await stt.final(pcm, turnStt?.up ? null : info.quietLen))
        if (!text) { ownerSpeaking = false; early.stop(); flushBack(); return }
        pipeline.heard(text)
        markLat('transcript')
        pushLine('user', text)
        noteLine('Owner', text)
        ownerSpeaking = false
        ready = early.take(text)
        working = false
        h.onPhase?.('thinking')
        dispatch({ type: 'utterance', text })
        flushBack()
      }).catch((e) => h.toast(errText(e)))
    },
    onDiscard: () => {
      ownerSpeaking = false; stt.reset(); discardTurnStt(); flushBack()
      const back = cont.merge('') // noise cancelled a turn: send it again
      if (back) dispatch({ type: 'utterance', text: back })
    },
  })
  let chain: Promise<unknown> = Promise.resolve()

  const src = ac.createMediaStreamSource(stream)
  // ponytail: ScriptProcessor is deprecated but needs no worklet file under the CSP; swap to AudioWorklet if removed
  const proc = ac.createScriptProcessor(FRAME, 1, 1)
  proc.onaudioprocess = (ev) => {
    const f = new Float32Array(ev.inputBuffer.getChannelData(0))
    const g = pttMode && !h.held.current ? new Float32Array(f.length) : f
    live?.push(g); apple?.push(g)
    seg.push(g)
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
          if (!working) {
            working = true
            const wait = statusLine('Working on it in the main chat', h.dev.current)
            if (wait) pushLine('status', wait)
          }
        }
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
    busy: (busy: boolean) => { dispatch({ type: 'botBusy', busy }); if (!busy) flushBack() },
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
  const { view, page, devMode } = useApp()
  const dev = useRef(devMode)
  dev.current = devMode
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
        level, held: heldRef, dev, toast: setToast, onLatency: () => {}, onPhase: (p) => patchPanel({ phase: p }), onCaption: (caption) => patchPanel({ caption }),
        onEnd: () => { voiceLive(agentId, false); callRef.current = null; setCall(null); setMuted(false); patchPanel({ active: false, phase: 'listening', muted: false, caption: '', lines: [] }) },
        help: (text) => showHelp(text, place.current),
      })
      patchPanel({ active: true, agentId, listen: c.listen, muted: false, phase: 'listening', caption: '', lines: [] })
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
  const mute = useCallback((on: boolean) => { callRef.current?.mute(on); setMuted(on); patchPanel({ muted: on }) }, [])
  const hold = useCallback((on: boolean) => { heldRef.current = on }, [])
  const toggle = useCallback((id: string) => { if (callRef.current) end(); else void start(id) }, [start, end])

  useEffect(() => { if (!live) end('disabled') }, [live, end])
  const startedAt = call?.startedAt ?? 0
  // The call survives focus loss, hiding to the tray and switching Bots; only the owner (or unmounting the app-level provider) ends it.
  useEffect(() => () => callRef.current?.close('unmount'), [])
  useEffect(() => on('talk:toggle', (d) => { if (liveRef.current && typeof d === 'string') toggle(d) }), [toggle])
  // A hold during a live call never runs a command: the call already hears it. Main can only be told to block more.
  useEffect(() => { void window.desktop?.commands?.callActive(!!call) }, [call])
  useEffect(() => {
    if (!call) return
    return window.desktop?.voice.onPtt?.((phase) => hold(phase === 'down'))
  }, [call, hold])
  useEffect(() => {
    if (!call) return
    // Escape that already closed a dialog, menu or field is not a hang-up.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if ((e.target as Element | null)?.closest?.('input,textarea,select,[contenteditable],[role=dialog],[role=menu],[role=listbox]') || document.querySelector('dialog[open],[aria-modal=true],[role=menu]')) return
      end('esc')
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [call, end])

  const value = useMemo<TalkCtx>(() => ({ active: !!call, agentId: call?.agentId ?? null, startedAt, level, start, end, toggle, muted, mute, hold }), [call, startedAt, muted, mute, hold, start, end, toggle])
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
