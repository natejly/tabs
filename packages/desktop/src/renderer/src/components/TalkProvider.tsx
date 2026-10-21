import type { Entry } from '@grokbot/protocol'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, speakBlob, transcribe, voiceInfo } from '../api'
import { on } from '../lib/bus'
import { micHint } from '../lib/micHint'
import { recordOwnSend } from '../lib/ownSend'
import { cleanForSpeech, pickEngine } from '../lib/speech'
import { createSentenceChunker } from '../lib/talk/chunk'
import { createTalkState, talkReduce, DEFAULT_TALK_CFG, type TalkAction, type TalkEvent } from '../lib/talk/machine'
import { createSpeechQueue } from '../lib/talk/queue'
import { createReplyAdapter } from '../lib/talk/replies'
import { createSegmenter } from '../lib/talk/vad'
import { wavBlob } from '../lib/talk/wav'
import { isMock } from '../lib/mock'
import { useEvents } from '../useEvents'
import { TalkPill } from './TalkPill'

const SAMPLE_RATE = 16000

export interface TalkCtx {
  active: boolean
  agentId: string | null
  startedAt: number
  /** Live mic level (RMS), read from a rAF loop so it does not re-render the tree. */
  level: { current: number }
  start(agentId: string): Promise<void>
  end(reason?: string): void
  toggle(agentId: string): void
}
const Ctx = createContext<TalkCtx>({ active: false, agentId: null, startedAt: 0, level: { current: 0 }, start: async () => {}, end: () => {}, toggle: () => {} })
export const useTalk = (): TalkCtx => useContext(Ctx)

/** One call: mic -> VAD -> transcribe -> send, and the Bot's reply -> sentences -> speech. Everything is decided by talkReduce. */
async function openCall(agentId: string, h: { level: { current: number }; onEnd(reason: string): void; toast(t: string): void }) {
  const settings = await window.desktop!.voice.getSettings()
  const info = await voiceInfo().catch(() => null)
  const engine = pickEngine(settings, !!info?.dictation.available)
  const startedAt = Date.now()
  // The Bot's newest entry now: only entries after it count as this call's replies (server seq, not clocks).
  const floorSeq = Math.max(0, ...(await api.transcript(agentId, undefined, 5)).entries.map((e) => e.seq))
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  let ac: AudioContext
  try { ac = new AudioContext({ sampleRate: SAMPLE_RATE }) } catch (e) { stream.getTracks().forEach((t) => t.stop()); throw e }

  let state = createTalkState(startedAt)
  let ended = false
  let muteReply = false // after a barge-in the rest of the old reply stays silent until the next send
  let echo = false // the current utterance began while our own TTS played, below barge level
  let lastLevel = 0
  let audio: HTMLAudioElement | null = null
  const prefetched = new Map<string, Promise<Blob>>()
  const adapter = createReplyAdapter(agentId, floorSeq)
  const chunker = createSentenceChunker({ clean: cleanForSpeech })

  const play = (blob: Blob, signal: AbortSignal) => new Promise<void>((resolve) => {
    const url = URL.createObjectURL(blob)
    const a = new Audio(url)
    audio = a
    const done = () => { URL.revokeObjectURL(url); signal.removeEventListener('abort', done); if (audio === a) audio = null; resolve() }
    a.onended = done; a.onerror = done
    signal.addEventListener('abort', () => { a.pause(); done() })
    a.play().catch(done)
  })
  const queue = createSpeechQueue({
    speak: (text, signal) => {
      if (engine === 'local') return window.desktop!.voice.say(text)
      const p = prefetched.get(text) ?? speakBlob(text, settings.openaiVoice, signal)
      prefetched.delete(text)
      return p.then((b) => (signal.aborted ? undefined : play(b, signal)))
    },
    prefetch: engine === 'openai' ? (text, signal) => { const p = speakBlob(text, settings.openaiVoice, signal); prefetched.set(text, p); p.catch(() => prefetched.delete(text)); return p } : undefined,
    onState: (playing) => dispatch({ type: 'tts', playing }),
    onError: () => {},
  })

  const teardown = () => {
    if (ended) return
    ended = true
    clearInterval(ticker)
    window.removeEventListener('beforeunload', hardStop)
    proc.onaudioprocess = null
    try { proc.disconnect(); src.disconnect() } catch { /* already disconnected */ }
    stream.getTracks().forEach((t) => t.stop())
    void ac.close().catch(() => {})
    queue.stop(); prefetched.clear(); audio?.pause(); void window.desktop!.voice.stopSaying()
    h.level.current = 0
    h.onEnd(reasonOf)
  }
  let reasonOf = 'ended'
  const hardStop = () => teardown()

  function run(a: TalkAction) {
    switch (a.type) {
      case 'stopSpeech': muteReply = true; chunker.flush(); queue.stop(); prefetched.clear(); audio?.pause(); void window.desktop!.voice.stopSaying(); break
      case 'interrupt': api.interrupt(agentId).catch(() => {}); break
      case 'send':
        muteReply = false; recordOwnSend(agentId)
        api.sendPrompt(agentId, a.text).catch((e) => { h.toast(e instanceof Error ? e.message : 'Could not send'); dispatch({ type: 'botBusy', busy: false }) })
        break
      case 'say': queue.enqueue(a.text); break
      case 'end': reasonOf = a.reason; void Promise.race([queue.idle(), new Promise((r) => setTimeout(r, 4000))]).then(teardown); break
    }
  }
  function dispatch(e: TalkEvent) {
    if (ended) return
    const r = talkReduce(state, e)
    state = r.state
    r.actions.forEach(run)
  }

  const speakDelta = (delta: string, final: boolean) => {
    if (muteReply) { if (final) chunker.flush(); return }
    for (const s of chunker.push(delta)) queue.enqueue(s)
    if (final) for (const s of chunker.flush()) queue.enqueue(s)
  }

  const seg = createSegmenter({
    sampleRate: SAMPLE_RATE, silenceMs: settings.vadSilenceMs,
    onLevel: (l) => { lastLevel = l; h.level.current = l },
    onSpeechStart: () => {
      echo = state.ttsPlaying && lastLevel < DEFAULT_TALK_CFG.bargeLevel
      dispatch({ type: 'speechStart', level: lastLevel, ttsPlaying: state.ttsPlaying })
    },
    onUtterance: (pcm) => {
      if (echo) return
      chain = chain.then(async () => {
        const text = (await transcribe(wavBlob(pcm, SAMPLE_RATE), { fast: true })).trim()
        if (text) dispatch({ type: 'utterance', text })
      }).catch((e) => h.toast(e instanceof Error ? e.message : 'Could not transcribe'))
    },
  })
  let chain: Promise<unknown> = Promise.resolve()

  const src = ac.createMediaStreamSource(stream)
  // ponytail: ScriptProcessor is deprecated but needs no worklet file under the CSP; swap to AudioWorklet if removed
  const proc = ac.createScriptProcessor(4096, 1, 1)
  proc.onaudioprocess = (ev) => seg.push(new Float32Array(ev.inputBuffer.getChannelData(0)))
  src.connect(proc); proc.connect(ac.destination)
  const ticker = setInterval(() => dispatch({ type: 'tick', nowMs: Date.now() }), 250)
  window.addEventListener('beforeunload', hardStop)

  return {
    startedAt,
    end: (reason: string) => dispatch({ type: 'end', reason }),
    /** Immediate teardown (window closed, provider unmounted): no farewell, the mic goes now. */
    close: (reason: string) => { reasonOf = reason; teardown() },
    feed(e: Entry) { const r = adapter.feed(e); r.events.forEach(dispatch); if (r.delta || r.final) speakDelta(r.delta, r.final) },
    busy: (busy: boolean) => dispatch({ type: 'botBusy', busy }),
  }
}
type Call = Awaited<ReturnType<typeof openCall>>

export function TalkProvider({ children }: { children: ReactNode }) {
  const [call, setCall] = useState<{ agentId: string; startedAt: number } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const callRef = useRef<Call | null>(null)
  const opening = useRef(false)
  const level = useRef(0)

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])

  const start = useCallback(async (agentId: string) => {
    if (callRef.current || opening.current) return
    const v = window.desktop?.voice
    if (!v) return setToast('Talk mode needs the Boathouse desktop app')
    opening.current = true
    try {
      let mic = await v.micStatus()
      if (mic === 'not-determined' && (await v.askMic())) mic = 'granted'
      const info = await voiceInfo().catch(() => null)
      const hint = micHint({ dictation: info?.dictation ?? { available: true }, mic })
      if (hint && mic !== 'granted') return setToast(hint.text)
      if (info && !info.dictation.available) return setToast(hint?.text ?? 'Talk mode needs an OpenAI key. Add one in Settings > Voice')
      const c = await openCall(agentId, { level, toast: setToast, onEnd: () => { callRef.current = null; setCall(null) } })
      callRef.current = c
      setCall({ agentId, startedAt: c.startedAt })
    } catch (e) {
      setToast(e instanceof Error && /denied|permission/i.test(e.message) ? 'Microphone is off for Boathouse' : "Couldn't start the call")
    } finally { opening.current = false }
  }, [])
  const end = useCallback((reason = 'owner') => callRef.current?.end(reason), [])
  const toggle = useCallback((id: string) => { if (callRef.current) end(); else void start(id) }, [start, end])

  // #mock only: the screenshot hook shows the in-call pill without a mic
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

  const value = useMemo<TalkCtx>(() => ({ active: !!call, agentId: call?.agentId ?? null, startedAt: call?.startedAt ?? 0, level, start, end, toggle }), [call, start, end, toggle])
  return (
    <Ctx.Provider value={value}>
      {children}
      {call && <TalkStream agentId={call.agentId} callRef={callRef} />}
      <TalkPill />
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
