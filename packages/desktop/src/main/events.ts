// Global SSE client for the main process: keeps `state` fresh and reports fresh entries.
import { syncMenuChecks } from './menuChecks'
import type { Agent, CodeNote, Entry, Task } from '@boathouse/protocol'
import { redact } from '@boathouse/protocol/redact'
import { mateFor, SSE_RESYNC, SSE_STALL_MS } from '@boathouse/protocol'
import { net, powerMonitor } from 'electron'
import { trackStatus, trackTool } from './runs'
import { trackBusyTask } from './keepAwakeLogic'
import { parseApprovals, parseSse } from './logic'
import { ApprovalTracker, SinceCursor, approvalAsEntry, isFreshEntry, parsePendingApprovals, runEventsLoop, watchOnline } from './eventsLogic'
import { onUnauthorizedChange, setUnauthorized } from './probe'
import { resolveApproval } from './notify'
import { getHalted } from './local-settings'
import { serverToken, serverUrl } from './server'
import { emitState, lifecycle, state } from './state'

const stallMs = Number(process.env.BOATHOUSE_SSE_STALL_MS) || SSE_STALL_MS // env override is for tests only

/** Generic taps for plugins that watch the live feed. Listeners must be cheap and never throw. */
export const taps = {
  /** A coding session changed to a state worth a note (already gated by Settings → Coding on the server). */
  codenote: new Set<(n: CodeNote) => void>(),
  /** A `tabs` command asked for a pairing code that needs the owner's yes (pairing.ts asks). */
  pairrequest: new Set<(r: unknown) => void>(),
}
const each = <T extends unknown[]>(set: Set<(...a: T) => void>, ...a: T): void => { for (const f of set) { try { f(...a) } catch { /* a tap never breaks the stream */ } } }

function applyEntry(e: Entry, connectedAt: number, resumed: boolean): boolean {
  const b = e.body
  if (b.kind !== 'approval') return false
  if (b.status !== 'pending') { state.approvals.delete(b.approvalId); resolveApproval(b.approvalId) }
  else if (resumed || e.createdAt >= connectedAt - 10 * 60_000) state.approvals.add(b.approvalId)
  return true
}

let loop: { wake(): void } | undefined
/** Drop whatever the stream is doing and reconnect now (wake from sleep, network back, Retry). */
export const reconnectEventsNow = (): void => loop?.wake()

export function startEvents(onFreshEntry: (e: Entry) => void, onEntry?: (e: Entry) => void): void {
  const cursor = new SinceCursor()
  const approvals = new ApprovalTracker()
  const hdr = () => ({ authorization: `Bearer ${serverToken()}` })
  loop = runEventsLoop({
    url: serverUrl,
    token: serverToken,
    stallMs,
    quitting: () => lifecycle.isQuitting,
    getSince: () => cursor.value,
    onUnauthorized: setUnauthorized,
    onError: (e) => console.error('[desktop] events:', redact(String((e as Error)?.stack ?? e))),
    onDown: () => { state.live = false; state.runs.clear(); state.busyTasks.clear(); emitState() },
    async onStream(res, { resumed, connectedAt, touch }) {
      try { // older pending cards never arrive over SSE: seed the real set, and tell the owner about any they missed while we were away
        const body: unknown = await (await fetch(`${serverUrl()}/api/approvals`, { headers: hdr(), signal: AbortSignal.timeout(5000) })).json()
        const ids = parseApprovals(body)
        if (ids) { state.approvals = new Set(ids); emitState() }
        for (const p of approvals.seed(parsePendingApprovals(body) ?? [], connectedAt - 30_000)) onFreshEntry(approvalAsEntry(p))
      } catch { /* keep what SSE gives us */ }
      try { // seed bot names for notification titles
        const r = await fetch(`${serverUrl()}/api/agents`, { headers: hdr() })
        for (const a of (await r.json()) as Agent[]) { state.agents.set(a.id, { name: a.name, status: a.status, mate: mateFor(a.id, a.avatar, a.isMain) }); trackStatus(state.runs, a.id, a.status, Date.now()) }
        emitState()
      } catch { /* names fall back to "Bot" */ }
      try { // coding sessions mid-turn hold the Mac awake too
        state.busyTasks.clear()
        for (const t of (await (await fetch(`${serverUrl()}/api/tasks`, { headers: hdr(), signal: AbortSignal.timeout(5000) })).json()) as Task[]) trackBusyTask(state.busyTasks, t)
      } catch { /* the live stream fills it in */ }
      try { // a code asked for while the stream was down: the event is one-shot, so read what is waiting
        for (const w of (await (await fetch(`${serverUrl()}/api/devices/pair/requests`, { headers: hdr(), signal: AbortSignal.timeout(5000) })).json()) as unknown[]) each(taps.pairrequest, w)
      } catch { /* the live event covers new ones */ }
      state.live = true
      emitState()
      const dec = new TextDecoder()
      let buf = ''
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        touch()
        const parsed = parseSse(buf + dec.decode(chunk, { stream: true }))
        buf = parsed.rest
        for (const f of parsed.frames) {
          if (f.event === SSE_RESYNC) { cursor.reset(); continue } // the server dropped rows older than its replay cap: `since` cannot be trusted
          let data: any
          try { data = JSON.parse(f.data) } catch { continue }
          if (f.event === 'agent') {
            const a = data as Agent
            state.agents.set(a.id, { name: a.name, status: a.status, mate: mateFor(a.id, a.avatar, a.isMain) })
            trackStatus(state.runs, a.id, a.status, Date.now())
            emitState()
          } else if (f.event === 'entry') {
            const e = data as Entry
            cursor.advance(e)
            if (applyEntry(e, connectedAt, resumed)) emitState()
            onEntry?.(e)
            if (e.body.kind === 'tool_call' && trackTool(state.runs, e.authorAgentId ?? e.agentId, e.body.toolUseId, e.body.name, Date.now())) emitState()
            const pending = e.body.kind === 'approval' && e.body.status === 'pending' ? e.body.approvalId : null
            if (isFreshEntry(e, connectedAt, resumed) && (pending === null || approvals.claim(pending))) onFreshEntry(e)
          } else if (f.event === 'task') {
            trackBusyTask(state.busyTasks, data as Task)
            emitState()
          } else if (f.event === 'codenote') {
            each(taps.codenote, data as CodeNote)
          } else if (f.event === 'pairrequest') {
            each(taps.pairrequest, data)
          }
        }
      }
    },
  })
  powerMonitor.on('resume', reconnectEventsNow)
  powerMonitor.on('unlock-screen', reconnectEventsNow)
  watchOnline(() => net.online, reconnectEventsNow)
  onUnauthorizedChange((on) => { if (!on) reconnectEventsNow() }) // the home beat found the token valid again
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
        const body = (await res.json()) as { halted?: boolean; keepAwake?: boolean; warnBeforeQuit?: boolean; menuBarItem?: boolean; quitMode?: string; showFullUrls?: boolean; budget?: { ntfy?: boolean } }
        halted = halted || body.halted === true
        state.notify = body.budget?.ntfy !== false
        state.warnBeforeQuit = body.warnBeforeQuit === true
        if (state.menuBarItem !== (body.menuBarItem === true)) { state.menuBarItem = body.menuBarItem === true; emitState() } // the tray follows
        state.quitMode = body.quitMode === 'double' ? 'double' : 'hold'
        state.showFullUrls = body.showFullUrls === true
        syncMenuChecks()
        if ((body.keepAwake !== false) !== state.keepAwake) { state.keepAwake = body.keepAwake !== false; emitState() }
      }
    } catch { /* server down: local file only */ }
    if (halted !== state.halted) { state.halted = halted; emitState() }
  }
  void tick()
  setInterval(() => void tick(), 15_000).unref()
}
