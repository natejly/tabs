import type { Notification } from './rpc.js'

type Item = Record<string, any>
type Linked = { thread: string; notes: Notification[] }[]
const HOLD = 200 // notifications kept per thread whose spawn call is not known yet
const THREADS = 20

/**
 * Codex (0.164) runs a sub-agent as its own thread: the parent shows a `collabAgentToolCall` item (tool `spawnAgent`) and, when it is known,
 * a `subAgentActivity` item or a `thread/started` with `parentThreadId`; the child's items then arrive with the child's `threadId`.
 * This maps each child thread to the spawn call that made it, so its rows carry `parent`, as a Claude Task subagent's do.
 * A child's notification that arrives before the link is held (bounded) and handed back once the thread is linked.
 */
export class SubAgents {
  private child = new Map<string, string>() // child thread id -> spawn call id
  private pending: string[] = [] // spawn calls whose thread is not known yet, oldest first
  private held = new Map<string, Notification[]>()
  constructor(private readonly mine: () => string) {}

  /** The spawn call a thread's rows belong under: null = the session's own thread, undefined = a thread not linked yet. */
  parent(thread: string): string | null | undefined { return thread === this.mine() ? null : this.child.get(thread) }

  hold(thread: string, n: Notification): void {
    if (!this.held.has(thread) && this.held.size >= THREADS) this.held.delete(this.held.keys().next().value!) // the oldest unlinked thread makes room: refusing the new one would hide every later child for the rest of the session
    const h = this.held.get(thread) ?? []
    if (h.length < HOLD) h.push(n)
    this.held.set(thread, h)
  }

  /** A `spawnAgent` call (started or completed): its receivers are linked, else it waits for a thread. Returns what was held for newly linked threads. */
  spawn(item: Item): Linked {
    if (item.tool !== 'spawnAgent') return []
    const ids = (Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds : []).filter((x: unknown): x is string => typeof x === 'string')
    if (!ids.length) { if (!this.pending.includes(item.id)) this.pending.push(item.id); return [] }
    const i = this.pending.indexOf(item.id)
    if (i >= 0) this.pending.splice(i, 1)
    return ids.flatMap((t) => {
      if (this.child.has(t) && this.child.get(t) !== item.id) this.child.set(t, item.id) // the spawn call names its receivers: that beats an earlier guess from the waiting list
      return this.link(t, item.id)
    })
  }

  /** A child thread appeared (`subAgentActivity` started, or `thread/started` with a parent we know). */
  link(thread: string, spawnId?: string): Linked {
    if (!thread || thread === this.mine() || this.child.has(thread)) return []
    const id = spawnId ?? this.pending.shift()
    if (!id) return []
    const i = this.pending.indexOf(id)
    if (i >= 0) this.pending.splice(i, 1)
    this.child.set(thread, id)
    const notes = this.held.get(thread) ?? []
    this.held.delete(thread)
    return [{ thread, notes }]
  }

  /** `thread/started`: only a thread whose parent is the session or one of its children is ours. */
  started(t: { id?: string; parentThreadId?: string | null } | undefined): Linked {
    const p = t?.parentThreadId
    return t?.id && p && (p === this.mine() || this.child.has(p)) ? this.link(t.id) : []
  }
}

/** The Task-shaped call a spawn becomes, so the runner's subagent tracking (plan.ts trackSub) names the group. */
export function spawnUse(it: Item): { id: string; name: string; input: Record<string, unknown> } {
  const prompt = typeof it.prompt === 'string' ? it.prompt : ''
  const first = prompt.split('\n').find((l) => l.trim())?.trim().slice(0, 60)
  return { id: it.id, name: 'Agent', input: { description: first || 'Sub-agent', prompt: prompt.slice(0, 4000), ...(typeof it.model === 'string' && it.model ? { model: it.model } : {}) } }
}

/** How a finished spawn reads in the transcript: the agents' last messages, else the status. */
export function spawnResult(it: Item): { text: string; isError: boolean } {
  const states = Object.values((it.agentsStates && typeof it.agentsStates === 'object' ? it.agentsStates : {}) as Record<string, { status?: string; message?: string | null } | undefined>)
  const msg = states.map((s) => s?.message).filter((m): m is string => !!m).join('\n')
  const bad = it.status === 'failed' || it.status === 'interrupted' || states.some((s) => s?.status === 'errored' || s?.status === 'notFound')
  return { text: msg || (bad ? `Sub-agent ${it.status}` : 'Sub-agent started'), isError: bad }
}
