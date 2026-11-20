export interface PipelineIo {
  say(text: string, signal: AbortSignal): Promise<void>
  stop(): void
}

export interface PipelineEngine {
  start(): Promise<void>
  stop(): void
  onTranscript(cb: (text: string, who: 'user' | 'assistant') => void): void
  speak(text: string): Promise<void>
  interrupt(): void
  heard(text: string, who?: 'user' | 'assistant'): void
}

/** Mic transcript, one turn on the Bot's model, then the saved read-aloud voice. */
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
