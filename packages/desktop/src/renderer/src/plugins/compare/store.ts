import type { CompareView } from '@boathouse/protocol'
import { useSyncExternalStore } from 'react'
import { api } from '../../api'

/** The Debate dialog: closed, or open for the Bot whose composer started it, with the prompt typed after /debate. */
export type Setup = { agentId: string; prompt: string }
let setup: Setup | null = null
const subs = new Set<() => void>()
export const openSetup = (agentId: string | null, prompt = ''): void => { setup = agentId ? { agentId, prompt } : null; subs.forEach((f) => f()) }
export const getSetup = (): Setup | null => setup
export const useSetup = (): Setup | null => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, getSetup)

export const PHASE_WORD = { thinking: 'Thinking', working: 'Working', ready: 'Ready', needs: 'Needs you' } as const
/** Same model on both sides (an empty pick means each Bot's own model, so two empty picks on one Bot are the same). */
export const sameSide = (a: { agentId: string; model: string }, b: { agentId: string; model: string }): boolean => a.agentId === b.agentId && a.model === b.model

// One poll per compare group, shared by both panes' bars; it stops when no bar is mounted.
const views = new Map<string, CompareView>()
const watchers = new Map<string, { n: number; timer?: ReturnType<typeof setInterval> }>()
const vsubs = new Set<() => void>()
const emit = () => vsubs.forEach((f) => f())
export const refresh = async (id: string): Promise<CompareView | undefined> => {
  try { const v = await api.compareView(id); views.set(id, v); emit(); return v } catch { return undefined }
}
export const putView = (v: CompareView): void => { views.set(v.id, v); emit() }
/** The group's latest view, polled once a second while anything in it runs, then left alone. */
export function useCompareView(id: string): CompareView | undefined {
  const v = useSyncExternalStore((f) => {
    vsubs.add(f)
    const w = watchers.get(id) ?? { n: 0 }
    watchers.set(id, w)
    if (w.n++ === 0) {
      void refresh(id)
      w.timer = setInterval(() => { const cur = views.get(id); if (!cur || cur.panes.some((p) => p.endedAt === null)) void refresh(id) }, 1000)
    }
    return () => { vsubs.delete(f); if (--w.n === 0) { clearInterval(w.timer); watchers.delete(id) } }
  }, () => views.get(id))
  return v
}
