import { takeSpoken, toSpeakable, type Entry, type TalkListen } from '@boathouse/protocol'
import { api, errText, transcribe } from '../../api'
import { createBargeIn } from './bargein'
import { createSentenceChunker } from './chunk'
import { holdFor, QUIET_MS } from './endpoint'
import { DEFAULT_TALK_CFG, createTalkState, talkReduce, type TalkAction, type TalkEvent } from './machine'
import { pushLine } from './panel'
import { createSpeechQueue } from './queue'
import { createReplyAdapter } from './replies'
import { createTurnStt } from './stt'
import { createSegmenter } from './vad'
import { createVoice, type VoiceOpts } from './voice'
import { wavBlob } from '../wav'

const RATE = 16000
const FRAME = 1024 // mic frames of 64 ms: barge-in reacts within one
const DUCK = 0.12
/** A reply is read as one idea, not a lecture: this is the cap `takeSpoken` applies, and the rest stays in the chat. */
const MORE = ' and more in the chat'

export interface CallCfg { listen: TalkListen; silenceMs: number; engine: 'local' | 'openai' | null; voice: VoiceOpts; language: string }
export interface CallHooks {
  level: { current: number }
  /** True while fn or the shortcut holds push-to-talk. */
  held: { current: boolean }
  onPhase(p: 'listening' | 'thinking' | 'speaking'): void
  onCaption(text: string): void
  onEnd(reason: string): void
  onError(msg: string): void
}

/**
 * One call with a Bot: mic -> VAD -> transcribe -> send to the Bot's chat, and the Bot's streamed reply -> sentences -> speech.
 * Every decision (barge-in, interrupt, send, idle end) is `talkReduce`; this wires it to the microphone, the server and the speaker.
 * The words go through the Bot's ordinary chat (api.sendPrompt), so a call is the same conversation as typing: approvals, tools and history are unchanged.
 */
export async function openCall(agentId: string, cfg: CallCfg, h: CallHooks) {
  const startedAt = Date.now()
  // Only entries after this one are this call's replies (server seq, not clocks): a replay after a reconnect stays silent.
  const floorSeq = Math.max(0, ...(await api.transcript(agentId, undefined, 5)).entries.map((e) => e.seq))
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  let ac: AudioContext
  try { ac = new AudioContext({ sampleRate: RATE }) } catch (e) { stream.getTracks().forEach((t) => t.stop()); throw e }
  const voice = createVoice(cfg.voice)
  const adapter = createReplyAdapter(agentId, floorSeq)
  const chunker = createSentenceChunker({ clean: toSpeakable })
  let state = createTalkState(startedAt)
  let ended = false, reason = 'ended', muted = false
  let muteReply = false // after a barge-in the rest of the old reply stays silent until the next send
  let echo = false // the utterance began while our own voice played, below barge level
  let bargeCut = false // ...unless it then lasted: that is the owner talking over us
  let lastLevel = 0
  let raw = '', sent = '', spoken = ''
  let sayAbort = new AbortController()
  const handed = new Set<string>()
  const ptt = cfg.listen === 'ptt'

  const queue = createSpeechQueue({
    speak: async (text, signal) => {
      if (muted) return
      h.onCaption(text)
      const link = () => sayAbort.abort()
      signal.addEventListener('abort', link)
      try { await voice.say(text, sayAbort.signal) } finally { signal.removeEventListener('abort', link) }
    },
    onState: (playing) => {
      if (playing) { barge.playbackStarted(); h.onPhase('speaking') } else { barge.playbackStopped(); h.onPhase(state.busy ? 'thinking' : 'listening'); h.onCaption('') }
      dispatch({ type: 'tts', playing })
    },
  })
  const barge = createBargeIn({
    level: DEFAULT_TALK_CFG.bargeLevel,
    duck: () => voice.volume(DUCK),
    restore: () => voice.volume(1),
    cut: () => { bargeCut = true; dispatch({ type: 'speechStart', level: DEFAULT_TALK_CFG.bargeLevel, ttsPlaying: true }) },
  })
  const stopSpeech = () => { queue.stop(); sayAbort.abort(); sayAbort = new AbortController(); voice.stop(); chunker.flush(); raw = sent = spoken = '' }

  const sttRun = (pcm: Float32Array, kind: 'partial' | 'spec' | 'final') =>
    transcribe(wavBlob(pcm, RATE), { partial: kind !== 'final', ...(cfg.engine ? { engine: cfg.engine } : {}), ...(cfg.language !== 'auto' ? { language: cfg.language } : {}) }).then((t) => t.trim())
  const stt = createTurnStt({ run: sttRun })

  const speakDelta = (delta: string, final: boolean) => {
    if (muteReply) { if (final) { chunker.flush(); raw = sent = spoken = '' } return }
    raw += delta
    const allow = takeSpoken(raw)
    let extra = allow.startsWith(sent) ? allow.slice(sent.length) : ''
    if (extra && /\s$/.test(raw)) extra += ' '
    sent = allow
    const say = (s: string) => { spoken += (spoken ? ' ' : '') + s; queue.enqueue(s) }
    for (const s of chunker.push(extra)) say(s)
    if (final) {
      // A reply longer than the spoken cap says so, instead of stopping mid-thought.
      if (toSpeakable(raw).length > allow.length + 20) say(MORE.trim() + '.')
      for (const s of chunker.flush()) say(s)
      if (spoken) pushLine('assistant', spoken)
      raw = sent = spoken = ''
    }
  }

  function run(a: TalkAction) {
    switch (a.type) {
      case 'stopSpeech': muteReply = true; stopSpeech(); break
      case 'interrupt': api.interrupt(agentId).catch(() => {}); break
      case 'send':
        muteReply = false; raw = sent = spoken = ''; chunker.flush(); h.onPhase('thinking')
        api.sendPrompt(agentId, a.text).catch((e) => { h.onError(errText(e)); dispatch({ type: 'botBusy', busy: false }) })
        break
      case 'say': queue.enqueue(a.text); break
      case 'end': reason = a.reason; void Promise.race([queue.idle(), new Promise((r) => setTimeout(r, 4000))]).then(teardown); break
    }
  }
  function dispatch(e: TalkEvent) {
    if (ended) return
    const r = talkReduce(state, e)
    state = r.state
    r.actions.forEach(run)
  }

  const seg = createSegmenter({
    sampleRate: RATE,
    // Adaptive end of turn: a short quiet starts a speculative transcript, then the hold depends on what it says (endpoint.ts).
    quietMs: QUIET_MS, progressMs: 1500, silenceMs: ({ tailDrop }) => holdFor({ text: stt.text, maxMs: cfg.silenceMs, tailDrop }),
    onLevel: (l) => { lastLevel = l; h.level.current = l; barge.frame(l, (FRAME * 1000) / RATE) },
    onSpeechStart: () => {
      bargeCut = false
      echo = state.ttsPlaying && lastLevel < DEFAULT_TALK_CFG.bargeLevel
      if (!state.ttsPlaying) dispatch({ type: 'speechStart', level: lastLevel, ttsPlaying: false })
    },
    onProgress: (pcm) => { if (!echo || bargeCut) stt.progress(pcm) },
    onQuiet: (pcm) => { if (!echo || bargeCut) stt.quiet(pcm) },
    onUtterance: (pcm, _ms, info) => {
      if (echo && !bargeCut) { stt.reset(); return }
      chain = chain.then(async () => {
        const text = await stt.final(pcm, info.quietLen)
        if (!text) return
        pushLine('user', text)
        h.onPhase('thinking')
        dispatch({ type: 'utterance', text })
      }).catch((e) => h.onError(errText(e)))
    },
    onDiscard: () => stt.reset(),
  })
  let chain: Promise<unknown> = Promise.resolve()

  const src = ac.createMediaStreamSource(stream)
  // ponytail: ScriptProcessor is deprecated but needs no worklet file under the CSP; swap to AudioWorklet if it is removed.
  const proc = ac.createScriptProcessor(FRAME, 1, 1)
  proc.onaudioprocess = (ev) => {
    const f = new Float32Array(ev.inputBuffer.getChannelData(0))
    // Push to talk: the mic is gated shut unless the key is held, so nothing outside the hold is ever transcribed.
    seg.push(ptt && !hooksHeld() ? new Float32Array(f.length) : f)
  }
  const hooksHeld = () => h.held.current
  src.connect(proc); proc.connect(ac.destination)
  const ticker = setInterval(() => dispatch({ type: 'tick', nowMs: Date.now() }), 250)
  const hardStop = () => teardown()
  window.addEventListener('beforeunload', hardStop)

  function teardown() {
    if (ended) return
    ended = true
    clearInterval(ticker); stt.stop()
    window.removeEventListener('beforeunload', hardStop)
    proc.onaudioprocess = null
    try { proc.disconnect(); src.disconnect() } catch { /* already disconnected */ }
    stream.getTracks().forEach((t) => t.stop())
    void ac.close().catch(() => {})
    queue.stop(); voice.close()
    h.level.current = 0
    h.onEnd(reason)
  }

  return {
    startedAt,
    mute(on: boolean) {
      muted = on
      stream.getAudioTracks().forEach((t) => { t.enabled = !on })
      if (on) { queue.stop(); sayAbort.abort(); sayAbort = new AbortController(); voice.stop() }
    },
    end: (why: string) => dispatch({ type: 'end', reason: why }),
    /** Immediate teardown (the window closed, the host unmounted): no goodbye, the mic goes now. */
    close(why: string) { reason = why; teardown() },
    /** The playback level for the call card's bars. */
    outLevel: () => voice.level(),
    /** One entry of the Bot's stream: its reply becomes speech, its approvals pause the call. */
    feed(e: Entry) {
      // A Bot's voice_handback (or a voice_speak typed during the call) is said at the next pause, once.
      const b = e.body
      if (e.agentId === agentId && !e.authorAgentId && b.kind === 'tool_call' && b.status === 'done' && (b.name === 'voice_handback' || b.name === 'voice_speak') && e.seq > floorSeq && !handed.has(e.entryId)) {
        handed.add(e.entryId)
        const text = toSpeakable(String((b.input as { text?: unknown } | null)?.text ?? '')).trim()
        if (text) { pushLine('assistant', text); queue.enqueue(text) }
        return
      }
      const r = adapter.feed(e)
      if (r.delta || r.final) speakDelta(r.delta, r.final)
      for (const ev of r.events) dispatch(ev)
      if (r.retract) { chunker.flush(); spoken = ''; queue.stop() }
    },
    /** The Bot's run started or finished. */
    busy: (busy: boolean) => { dispatch({ type: 'botBusy', busy }); if (!busy) h.onPhase(queue.speaking ? 'speaking' : 'listening') },
  }
}
export type Call = Awaited<ReturnType<typeof openCall>>
