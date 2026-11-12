// Who is working, who needs the owner, who just finished. Pure: no electron, no clocks (callers pass `now`).
// Never reads tool input or thread text. Phrases are plain words, never a raw tool id.
import { MATE_COLORS, mateFor, stepPhrase, type AgentStatus, type MateColor, type MateShape, type NotchCrewMember, type NotchCrewMood, type NotchCrewState, type TaskKind, type TaskStatus } from '@boathouse/protocol'
import { MAX_CREW, MAX_PHRASE } from '../renderer/src/lib/notch'
import type { RunTrack } from './runs'

/** A "done" card shows for 2 minutes, after a run that lasted over 20 seconds. */
export const DONE_MS = 120_000
export const MIN_RUN_MS = 20_000
const WORKER_KINDS: readonly TaskKind[] = ['subagent', 'shell', 'cli']

export interface CrewAgent { name: string; status: AgentStatus; /** The Bot's Crewmate; derived from its id when the feed has none. */ mate?: { shape: MateShape; color: MateColor } }
export interface CrewTask { agentId: string; kind: TaskKind; status: TaskStatus; startedAt: number }
export interface CrewApproval { agentId: string; title: string }

/** What derivation needs from the world. */
export interface CrewInput {
  live: boolean
  halted: boolean
  agents: ReadonlyMap<string, CrewAgent>
  runs: ReadonlyMap<string, RunTrack>
  activity: ReadonlyMap<string, string>
  tasks: ReadonlyMap<string, CrewTask>
  approvals: ReadonlyMap<string, CrewApproval>
  /** Bot whose chat the owner is looking at (opening it retires its done card). */
  visibleChat: string | null
  now: number
}

/** Bookkeeping that survives between pushes. Replaced, never mutated. */
export interface CrewTrack {
  /** Bot -> start of the run seen last time. */
  running: ReadonlyMap<string, number>
  /** Bots whose current run logged an error entry. */
  errored: ReadonlySet<string>
  /** Bot -> a finished run still on show. */
  ended: ReadonlyMap<string, { at: number; error: boolean }>
}
export const emptyTrack = (): CrewTrack => ({ running: new Map(), errored: new Set(), ended: new Map() })

/** An error entry landed in this Bot's chat. Only counts while a run is live. */
export function noteError(t: CrewTrack, agentId: string): CrewTrack {
  if (!t.running.has(agentId) || t.errored.has(agentId)) return t
  return { ...t, errored: new Set(t.errored).add(agentId) }
}

/** The owner opened this Bot's chat: its done or error card goes away. */
export function dismiss(t: CrewTrack, agentId: string): CrewTrack {
  if (!t.ended.has(agentId)) return t
  const ended = new Map(t.ended)
  ended.delete(agentId)
  return { ...t, ended }
}

/** Collapse whitespace, strip control characters, cut to MAX_PHRASE on a character boundary. */
export function plain(s: string, max = MAX_PHRASE): string {
  const t = Array.from(s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim())
  return t.length > max ? `${t.slice(0, max - 1).join('').trimEnd()}…` : t.join('')
}

/** A string that is a bare identifier (get_weather, claude_code.start, mcp__x__y) is not words. */
const looksRaw = (s: string): boolean => !/\s/.test(s) && /[_.:]|^[a-z]+[A-Z]/.test(s) || /^mcp__/.test(s)

/** Activity line first, then the plain step for the current tool, then 'Thinking'. */
export function runPhrase(activity: string | undefined, tool: string | null, workers: number, hasRun: boolean): string {
  const a = activity ? plain(activity) : ''
  if (a && !looksRaw(a) && a.toLowerCase() !== tool?.toLowerCase()) return a
  const step = tool ? stepPhrase(tool)?.doing : undefined
  if (step) return plain(step)
  if (tool) return 'Working'
  return !hasRun && workers > 0 ? 'Helpers are working' : 'Thinking'
}

/** Crewmate mood for a notch state: working, waiting for the owner, error, done. */
export const MOOD: Record<NotchCrewState, NotchCrewMood> = { running: 'working', needs: 'waiting', error: 'error', done: 'done' }

const ORDER: Record<NotchCrewState, number> = { needs: 0, error: 1, running: 2, done: 3 }

export function deriveCrew(prev: CrewTrack, i: CrewInput): { crew: NotchCrewMember[]; track: CrewTrack } {
  if (!i.live || i.halted) return { crew: [], track: emptyTrack() }
  const workers = new Map<string, { n: number; since: number }>()
  for (const t of i.tasks.values()) {
    if (t.status !== 'running' || !WORKER_KINDS.includes(t.kind)) continue
    const w = workers.get(t.agentId) ?? { n: 0, since: t.startedAt }
    workers.set(t.agentId, { n: w.n + 1, since: Math.min(w.since, t.startedAt) })
  }
  const asks = new Map<string, { n: number; title: string; id: string }>()
  for (const [id, a] of i.approvals) {
    const cur = asks.get(a.agentId)
    asks.set(a.agentId, { n: (cur?.n ?? 0) + 1, title: cur?.title ?? a.title, id: cur?.id ?? id })
  }

  const running = new Map<string, number>()
  const errored = new Set<string>()
  const ended = new Map<string, { at: number; error: boolean }>()
  for (const [id, e] of prev.ended) if (i.now - e.at < DONE_MS && i.agents.has(id) && i.visibleChat !== id) ended.set(id, e)

  const members: NotchCrewMember[] = []
  const ids = new Set([...i.agents.keys()])
  for (const id of ids) {
    const agent = i.agents.get(id)!
    const run = i.runs.get(id)
    const w = workers.get(id)
    const ask = asks.get(id)
    const live = !!run || !!w
    const at = run?.startedAt ?? w?.since ?? null
    if (live) {
      running.set(id, prev.running.get(id) ?? at ?? i.now)
      if (prev.errored.has(id)) errored.add(id)
      ended.delete(id) // a new run replaces the old card
    } else {
      const began = prev.running.get(id)
      if (began !== undefined) {
        const error = prev.errored.has(id)
        if ((error || i.now - began > MIN_RUN_MS) && i.visibleChat !== id) ended.set(id, { at: i.now, error })
      }
    }
    const fin = ended.get(id)
    const state: NotchCrewState | null = ask ? 'needs' : live ? 'running' : fin ? (fin.error ? 'error' : 'done') : null
    if (!state) continue
    const phrase = state === 'needs' ? plain(ask!.title) || 'Needs your OK'
      : state === 'done' ? 'Finished'
      : state === 'error' ? 'Something went wrong'
      : runPhrase(i.activity.get(id), run?.tool ?? null, w?.n ?? 0, !!run)
    const mate = agent.mate ?? mateFor(id)
    members.push({
      id,
      name: plain(agent.name) || 'Bot',
      shape: mate.shape,
      color: MATE_COLORS[mate.color],
      mood: MOOD[state],
      state,
      phrase: phrase || 'Working',
      startedAt: live ? at : null,
      endedAt: !live && fin ? fin.at : null,
      workers: w?.n ?? 0,
      approvalId: ask?.id ?? null,
      approvals: ask?.n ?? 0,
    })
  }
  const recent = (m: NotchCrewMember): number => m.endedAt ?? m.startedAt ?? 0
  members.sort((a, b) => ORDER[a.state] - ORDER[b.state] || recent(b) - recent(a) || a.id.localeCompare(b.id))
  return { crew: members.slice(0, MAX_CREW), track: { running, errored, ended } }
}

/** Next time something here expires on its own (a done card), or null. */
export function nextExpiry(t: CrewTrack): number | null {
  let at: number | null = null
  for (const e of t.ended.values()) at = at === null ? e.at + DONE_MS : Math.min(at, e.at + DONE_MS)
  return at
}

/** At most `perSec` calls per second, only when the value changed. Trailing push so the last change is never lost. */
export function createThrottle(send: (json: string) => void, o: { perSec?: number; now: () => number; setTimer: (fn: () => void, ms: number) => unknown; clearTimer: (h: unknown) => void }): ((json: string) => void) & { reset(): void } {
  const gap = 1000 / (o.perSec ?? 5)
  let last = '' // what the helper has
  let lastAt = -Infinity
  let want: string | null = null
  let timer: unknown = null
  const flush = () => {
    timer = null
    if (want === null || want === last) { want = null; return }
    last = want
    want = null
    lastAt = o.now()
    send(last)
  }
  const push = (json: string) => {
    if (json === last && want === null) return
    want = json
    if (timer !== null) return
    const wait = lastAt + gap - o.now()
    if (wait <= 0) flush()
    else timer = o.setTimer(flush, wait)
  }
  // A new helper process has seen nothing: forget what was sent so the next push goes out.
  return Object.assign(push, { reset: () => { if (timer !== null) o.clearTimer(timer); timer = null; want = null; last = ''; lastAt = -Infinity } })
}
