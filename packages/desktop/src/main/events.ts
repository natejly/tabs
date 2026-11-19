// Global SSE client for the main process: keeps `state` fresh and reports fresh entries.
import type { Agent, Entry, PendingApproval, Task } from '@boathouse/protocol'
import { redact } from '@boathouse/protocol/redact'
import { SSE_STALL_MS } from '@boathouse/protocol'
import { trackStatus, trackTool } from './runs'
import { parseApprovals, parseSse, sseBackoffMs } from './logic'
import { resolveApproval } from './notify'
import { getHalted } from './local-settings'
import { serverToken, serverUrl } from './server'
import { emitState, lifecycle, state } from './state'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const stallMs = Number(process.env.BOATHOUSE_SSE_STALL_MS) || SSE_STALL_MS // env override is for tests only

/** Generic taps for plugins that watch the live feed (the notch). Listeners must be cheap and never throw. */
export const taps = {
  /** `line` null = the Bot's live line ended. */
  activity: new Set<(agentId: string, line: string | null) => void>(),
  task: new Set<(t: Task) => void>(),
  /** The full pending list, on every (re)connect. */
  approvals: new Set<(list: PendingApproval[]) => void>(),
  entry: new Set<(e: Entry) => void>(),
}
/** The server only pays for the `activity` line while some stream asks for it, so ask only while a plugin wants it. */
export const feedOptions = { activity: (): boolean => false }
let current: AbortController | null = null
/** Reconnect now (a plugin changed what it wants from the stream). */
export const reconnectEvents = (): void => current?.abort()
const each = <T extends unknown[]>(set: Set<(...a: T) => void>, ...a: T): void => { for (const f of set) { try { f(...a) } catch { /* a tap never breaks the stream */ } } }

function applyEntry(e: Entry, connectedAt: number): boolean {
  const b = e.body
  if (b.kind !== 'approval') return false
  if (b.status !== 'pending') { state.approvals.delete(b.approvalId); resolveApproval(b.approvalId) }
  else if (e.createdAt >= connectedAt - 10 * 60_000) state.approvals.add(b.approvalId)
  return true
}

export function startEvents(onFreshEntry: (e: Entry) => void, onEntry?: (e: Entry) => void, onInbox?: (id: string) => void): void {
  void (async () => {
    let dog: NodeJS.Timeout | undefined
    for (let attempt = 0; !lifecycle.isQuitting; ) {
      try {
        const connectedAt = Date.now()
        const ac = new AbortController()
        current = ac
        let last = Date.now() // a dead stream (sleep, network change) never errors: abort it when pings stop
        dog = setInterval(() => { if (Date.now() - last > stallMs) ac.abort() }, Math.min(5000, stallMs / 3))
        const res = await fetch(`${serverUrl()}/events${feedOptions.activity() ? '?activity=1' : ''}`, { headers: { authorization: `Bearer ${serverToken()}` }, signal: ac.signal })
        if (!res.ok || !res.body) throw new Error(`events ${res.status}`)
        attempt = 0
        try { // older pending cards never arrive over SSE: seed the real set
          const body: unknown = await (await fetch(`${serverUrl()}/api/approvals`, { headers: { authorization: `Bearer ${serverToken()}` }, signal: AbortSignal.timeout(5000) })).json()
          const ids = parseApprovals(body)
          if (ids) { state.approvals = new Set(ids); each(taps.approvals, body as PendingApproval[]); emitState() }
        } catch { /* keep what SSE gives us */ }
        try { // seed bot names for notification titles
          const r = await fetch(`${serverUrl()}/api/agents`, { headers: { authorization: `Bearer ${serverToken()}` } })
          for (const a of (await r.json()) as Agent[]) { state.agents.set(a.id, { name: a.name, status: a.status, color: a.color, blade: a.blade }); trackStatus(state.runs, a.id, a.status, Date.now()) }
          emitState()
        } catch { /* names fall back to "Bot" */ }
        if (taps.task.size) { // running work started before this stream opened
          try {
            const r = await fetch(`${serverUrl()}/api/tasks`, { headers: { authorization: `Bearer ${serverToken()}` }, signal: AbortSignal.timeout(5000) })
            const list: unknown = await r.json()
            if (Array.isArray(list)) for (const t of list as Task[]) if (t?.status === 'running') each(taps.task, t)
          } catch { /* task events still arrive */ }
        }
        state.live = true
        emitState()
        const dec = new TextDecoder()
        let buf = ''
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          last = Date.now()
          const parsed = parseSse(buf + dec.decode(chunk, { stream: true }))
          buf = parsed.rest
          for (const f of parsed.frames) {
            let data: any
            try { data = JSON.parse(f.data) } catch { continue }
            if (f.event === 'agent') {
              const a = data as Agent
              state.agents.set(a.id, { name: a.name, status: a.status, color: a.color, blade: a.blade })
              trackStatus(state.runs, a.id, a.status, Date.now())
              emitState()
            } else if (f.event === 'entry') {
              const e = data as Entry
              each(taps.entry, e)
              if (applyEntry(e, connectedAt)) emitState()
              onEntry?.(e)
              if (e.body.kind === 'tool_call' && trackTool(state.runs, e.authorAgentId ?? e.agentId, e.body.toolUseId, e.body.name, Date.now())) emitState()
              if (e.createdAt >= connectedAt - 30_000) onFreshEntry(e)
            } else if (f.event === 'activity') {
              const a = data as { agentId?: unknown; line?: unknown }
              if (typeof a.agentId === 'string') each(taps.activity, a.agentId, typeof a.line === 'string' ? a.line : null)
            } else if (f.event === 'task') {
              each(taps.task, data as Task)
            } else if (f.event === 'inbox') {
              // Read/archived/removed on any device retires the matching notification.
              const ev = data as { type: 'upsert'; item: { id: string; read: boolean; archived: boolean } } | { type: 'remove'; id: string }
              if (ev.type === 'remove') onInbox?.(ev.id)
              else if (ev.item.read || ev.item.archived) onInbox?.(ev.item.id)
            }
          }
        }
      } catch (e) {
        if (lifecycle.isQuitting) return
        console.error('[desktop] events:', redact(String((e as Error)?.stack ?? e)))
      } finally { clearInterval(dog); state.live = false; state.runs.clear(); emitState() }
      await sleep(sseBackoffMs(attempt++))
    }
  })()
}

/** Refreshes `halted` from the local file and (best effort) the server every 15 s. */
export function startHaltedPoll(): void {
  const tick = async () => {
    let halted = getHalted()
    try {
      const res = await fetch(`${serverUrl()}/api/settings`, {
        headers: { authorization: `Bearer ${serverToken()}` },
        signal: AbortSignal.timeout(3000),
      })
      if (res.ok) {
        const body = (await res.json()) as { halted?: boolean; budget?: { ntfy?: boolean } }
        halted = halted || body.halted === true
        state.notify = body.budget?.ntfy !== false
      }
    } catch { /* server down: local file only */ }
    if (halted !== state.halted) { state.halted = halted; emitState() }
  }
  void tick()
  setInterval(() => void tick(), 15_000).unref()
}
