import { useSyncExternalStore } from 'react'

/** What the compare overlay shows: nothing, the "ask two" form (started from a Bot's composer), or a running group. */
export type CompareState = { kind: 'closed' } | { kind: 'setup'; agentId: string } | { kind: 'group'; id: string }
let state: CompareState = { kind: 'closed' }
const subs = new Set<() => void>()
export const setCompare = (s: CompareState): void => { state = s; subs.forEach((f) => f()) }
export const useCompare = (): CompareState => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => state)

/** Words for the pane footer. */
export const PHASE_WORD = { thinking: 'Thinking', working: 'Working', ready: 'Ready', needs: 'Needs you' } as const
/** Same model on both sides (an empty pick means each Bot's own model, so two empty picks on one Bot are the same). */
export const sameSide = (a: { agentId: string; model: string }, b: { agentId: string; model: string }): boolean => a.agentId === b.agentId && a.model === b.model
