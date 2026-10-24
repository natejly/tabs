import type { HandsFreeChoice } from '@boathouse/protocol'
import { createRealtimeLink } from './realtime'

export type HandsFreeMode = 's2s' | 'pipeline'

/** `auto` and an explicit speech-to-speech pick both need a key. Without one, the call is the pipeline. */
export function resolveHandsFree(choice: HandsFreeChoice, hasKey: boolean): HandsFreeMode {
  if (choice === 'pipeline' || !hasKey) return 'pipeline'
  return 's2s'
}

export interface HandsFreeEngine {
  start(): Promise<void>
  stop(): void
  onTranscript(cb: (text: string, who: 'user' | 'assistant') => void): void
  speak(text: string): Promise<void>
  interrupt(): void
}

export interface SpeechIo {
  send(json: object): void
  onAudio(pcm: Float32Array): void
  /** The Realtime model asked for a tool. The caller hands the owner's words to the Bot; this engine does not run tools. */
  handoff(userText: string): void
  onError(msg: string, fatal: boolean): void
  stopAudio(): void
  onSpeechStart?(): void
  open?(): Promise<void>
  close?(): void
}

export interface SpeechEngine extends HandsFreeEngine {
  handle(e: unknown): void
  appendAudio(pcm: Float32Array): void
}

export function createSpeechToSpeechEngine(io: SpeechIo): SpeechEngine {
  const cbs = new Set<(text: string, who: 'user' | 'assistant') => void>()
  let lastUser = ''
  let handed = false
  const tell = (who: 'user' | 'assistant', text: string) => { for (const cb of cbs) cb(text, who) }
  const link = createRealtimeLink({
    send: io.send,
    onSpeechStart: () => { handed = false; io.onSpeechStart?.() },
    onPartial: () => {},
    onFinal: (text) => { lastUser = text; handed = false; tell('user', text) },
    onAudio: io.onAudio,
    onSpeakDone: () => {},
    onError: io.onError,
    onAssistant: (text) => { if (!handed) tell('assistant', text) },
    onTool: () => {
      if (handed || !lastUser) return
      handed = true
      io.stopAudio()
      link.cut()
      io.handoff(lastUser)
    },
  })
  return {
    async start() { await io.open?.() },
    stop() { link.cut(); io.close?.() },
    onTranscript(cb) { cbs.add(cb) },
    speak: (text) => link.speak(text),
    interrupt() { io.stopAudio(); link.cut() },
    handle: link.handle,
    appendAudio: link.appendAudio,
  }
}

export interface PipelineIo {
  say(text: string, signal: AbortSignal): Promise<void>
  stop(): void
}

export interface PipelineEngine extends HandsFreeEngine {
  heard(text: string, who?: 'user' | 'assistant'): void
}

/** STT, the Bot's normal turn, and the saved TTS. Kokoro is not in this tree; local speech is the macOS voice. */
export function createPipelineEngine(io: PipelineIo): PipelineEngine {
  const cbs = new Set<(text: string, who: 'user' | 'assistant') => void>()
  let ac = new AbortController()
  return {
    async start() {},
    stop() { ac.abort(); io.stop() },
    onTranscript(cb) { cbs.add(cb) },
    speak(text) { return io.say(text, ac.signal) },
    interrupt() { ac.abort(); ac = new AbortController(); io.stop() },
    heard(text, who = 'user') {
      const t = text.trim()
      if (t) for (const cb of cbs) cb(t, who)
    },
  }
}

export function selectHandsFree(mode: HandsFreeMode, make: { s2s(): HandsFreeEngine; pipeline(): HandsFreeEngine }): HandsFreeEngine {
  return mode === 's2s' ? make.s2s() : make.pipeline()
}
