import { toSpeakable } from '@boathouse/protocol'

export interface SpeechQueueOpts {
  speak(text: string, signal: AbortSignal): Promise<void>
  /** Warm the next item (e.g. fetch TTS audio) while the current one plays. */
  prefetch?(text: string, signal: AbortSignal): Promise<unknown>
  onState?(speaking: boolean): void
  onError?(err: unknown, text: string): void
}
interface Item { text: string; pre: boolean }

export function createSpeechQueue(o: SpeechQueueOpts) {
  let pending: Item[] = [], running = false, ac = new AbortController()
  let waiters: (() => void)[] = []

  const prefetchNext = () => {
    const n = pending[0]
    if (!n || n.pre || !o.prefetch) return
    n.pre = true
    Promise.resolve().then(() => o.prefetch!(n.text, ac.signal)).catch(() => {})
  }
  async function run() {
    running = true; o.onState?.(true)
    while (pending.length) {
      const it = pending.shift()!, signal = ac.signal
      prefetchNext()
      try { await o.speak(it.text, signal) } catch (e) { if (!signal.aborted) o.onError?.(e, it.text) }
    }
    running = false; o.onState?.(false)
    const w = waiters; waiters = []; w.forEach((f) => f())
  }
  return {
    enqueue(text: string): void {
      const spoken = toSpeakable(text)
      if (!spoken) return
      pending.push({ text: spoken, pre: false })
      if (!running) void run()
      else if (pending.length === 1) prefetchNext()
    },
    stop(): void {
      pending = []; ac.abort(); ac = new AbortController()
    },
    get speaking(): boolean { return running },
    idle: (): Promise<void> => (running ? new Promise((r) => waiters.push(r)) : Promise.resolve()),
  }
}
