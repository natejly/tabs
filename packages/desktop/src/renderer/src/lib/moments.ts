import type { Entry } from '@boathouse/protocol'
import { useEffect, useState } from 'react'

/**
 * Character hooks. The chrome does not animate for these; a Bot's character does.
 * Each moment is a `boathouse:moment` CustomEvent on window with a MomentDetail.
 *   sent      the owner's message reached this Bot (live, not history)
 *   approval  a new approval card is waiting on the owner
 *   run-done  the Bot went from working to idle after at least RUN_MIN_MS
 *   greet     an empty chat opened (rare, delight)
 */
export type MomentKind = 'sent' | 'approval' | 'run-done' | 'greet'
export interface MomentDetail { kind: MomentKind; agentId: string; /** run-done only: how long the run took. */ ms?: number }
export const MOMENT_EVENT = 'boathouse:moment'
/** Shorter runs are routine; a celebration for every one would wear thin. */
export const RUN_MIN_MS = 20_000

export function moment(d: MomentDetail, target: EventTarget = window): void {
  target.dispatchEvent(new CustomEvent<MomentDetail>(MOMENT_EVENT, { detail: d }))
}

/** Watches the live streams and raises moments. History (createdAt before `since`) never counts; each entry fires once. */
export function createMoments(since: number, fire: (d: MomentDetail) => void = (d) => moment(d)) {
  const seen = new Set<string>()
  const runStart = new Map<string, number>()
  return {
    entry(e: Entry): void {
      if (e.createdAt < since || seen.has(e.entryId)) return
      const b = e.body
      if (b.kind === 'user_message' && b.initiator === 'user') { seen.add(e.entryId); fire({ kind: 'sent', agentId: e.agentId }) }
      else if (b.kind === 'approval' && b.status === 'pending') { seen.add(e.entryId); fire({ kind: 'approval', agentId: e.agentId }) }
    },
    agent(a: { id: string; status: string }, now = Date.now()): void {
      if (a.status === 'idle') {
        const t = runStart.get(a.id)
        runStart.delete(a.id)
        if (t !== undefined && now - t >= RUN_MIN_MS) fire({ kind: 'run-done', agentId: a.id, ms: now - t })
      } else if (!runStart.has(a.id)) runStart.set(a.id, now)
    },
  }
}

/** Brief moods the Crewmate wears for a moment (existing engine moods via APP_MOOD: celebrating -> done, listening -> thinking). Approval needs none: the Bot's `waiting` status already drives it. */
const PULSE: Partial<Record<MomentKind, { mood: 'celebrating' | 'listening'; ms: number }>> = { 'run-done': { mood: 'celebrating', ms: 1800 }, sent: { mood: 'listening', ms: 700 } }

/** The mood override for one Bot while a moment plays, else null. */
export function useMomentMood(agentId: string): 'celebrating' | 'listening' | null {
  const [m, setM] = useState<'celebrating' | 'listening' | null>(null)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const on = (e: Event) => {
      const d = (e as CustomEvent<MomentDetail>).detail, p = PULSE[d.kind]
      if (d.agentId !== agentId || !p) return
      setM(p.mood); clearTimeout(t); t = setTimeout(() => setM(null), p.ms)
    }
    window.addEventListener(MOMENT_EVENT, on)
    return () => { window.removeEventListener(MOMENT_EVENT, on); clearTimeout(t) }
  }, [agentId])
  return m
}
