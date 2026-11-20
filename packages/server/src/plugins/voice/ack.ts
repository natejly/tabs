export type AckKind = 'work' | 'lookup'

// Every phrase is 12+ chars so the client chunkers (FIRST_MIN = 12) speak it as its own first chunk.
const POOL: Record<AckKind, string[]> = {
  work: ['Sure, on it.', "Okay, I'll take care of that.", 'Got it, starting on that.'],
  lookup: ['Sure, checking that.', 'One sec, looking.', 'Let me take a look.'],
}
// ponytail: in memory, lost on restart; a repeat after a restart is harmless.
const last = new Map<string, string>()

export interface AckOpts {
  agentId: string
  /** Silence threshold in ms; 0 or less disables the ack. */
  ms: number
  /** The turn looks like real work: ack by timer too. Otherwise only a tool call acks. */
  timed: AckKind | false
  say(phrase: string): void
  /** The owner just interrupted the bot: no silence timer. A tool-call (handoff) ack still speaks. */
  barge?: boolean
  signal?: AbortSignal
  setTimer?(fn: () => void, ms: number): unknown
  clearTimer?(t: unknown): void
}

export function pick(agentId: string, kind: AckKind, rnd = Math.random): string {
  const left = POOL[kind].filter((p) => p !== last.get(`${agentId}:${kind}`))
  const p = left[Math.floor(rnd() * left.length)]!
  last.set(`${agentId}:${kind}`, p)
  return p
}

/** A spoken "on it" for a voice turn that goes quiet. At most one per turn, never after real text or an abort. A barge-in only disarms the timer. */
export function createAck(o: AckOpts): { text(): void; tool(kind: AckKind): void; done(): void } {
  if (o.ms <= 0) return { text() {}, tool() {}, done() {} }
  const set = o.setTimer ?? ((f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t })
  const clear = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let timer: unknown
  let used = false
  const stop = () => { if (timer !== undefined) { clear(timer); timer = undefined } }
  const fire = (kind: AckKind) => {
    stop()
    if (used || o.signal?.aborted) return
    used = true
    o.say(`${pick(o.agentId, kind)} `)
  }
  if (o.timed && !o.barge) timer = set(() => fire(o.timed as AckKind), o.ms)
  return {
    text() { used = true; stop() },
    tool(kind) { fire(kind) },
    done() { stop() },
  }
}
