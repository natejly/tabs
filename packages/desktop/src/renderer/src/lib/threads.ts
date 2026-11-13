import type { ThreadInfo } from '@boathouse/protocol'
import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api'

export const threadTitle = (t: ThreadInfo): string => t.title || 'New thread'

/** At most this many tabs; narrower windows show fewer (never under TAB_MIN). */
export const TAB_MAX = 5
export const TAB_MIN = 2
/** Room one tab is budgeted, gap included. Tabs shrink and ellipsize a little past this, so a rough figure is enough. */
export const TAB_SLOT = 136

/** How many tabs fit in `avail` px: as many as fit, between TAB_MIN and TAB_MAX. */
export const tabBudget = (avail: number): number => Math.max(TAB_MIN, Math.min(TAB_MAX, Math.floor(avail / TAB_SLOT)))

/** Needs the owner's eyes: running, queued behind another run, or a reply/approval card waiting. */
export const needsAttention = (t: ThreadInfo): boolean => t.state !== 'idle' || t.unread

/**
 * Tabs: the open thread, then threads that are running or want the owner, then the most recently active, up to `budget`.
 * Shown in creation order so tabs hold their places while you click. Everything else (and archived) is only in the More menu.
 * `all` is every live thread in that same stable order (what Mod Shift [ / ] cycles through).
 */
export function splitThreads(threads: ThreadInfo[], currentId: string, budget = TAB_MAX): { strip: ThreadInfo[]; more: ThreadInfo[]; archived: ThreadInfo[]; all: ThreadInfo[] } {
  const byActivity = (a: ThreadInfo, b: ThreadInfo) => b.lastActivityAt - a.lastActivityAt
  const byCreated = (a: ThreadInfo, b: ThreadInfo) => a.createdAt - b.createdAt
  const live = threads.filter((t) => !t.archived)
  const sorted = [...live].sort(byActivity)
  const ranked = [...live.filter((t) => t.id === currentId), ...sorted.filter((t) => t.id !== currentId && needsAttention(t)), ...sorted.filter((t) => t.id !== currentId && !needsAttention(t))]
  const keep = new Set(ranked.slice(0, Math.max(1, budget)).map((t) => t.id))
  return {
    strip: live.filter((t) => keep.has(t.id)).sort(byCreated),
    more: live.filter((t) => !keep.has(t.id)).sort(byActivity),
    archived: threads.filter((t) => t.archived).sort(byActivity),
    all: [...live].sort(byCreated),
  }
}

/** The thread after/before `id` in `strip`, wrapping; undefined when there is nowhere to go. */
export function stepThread(strip: ThreadInfo[], id: string, dir: 1 | -1): ThreadInfo | undefined {
  if (strip.length < 2) return undefined
  const i = strip.findIndex((t) => t.id === id)
  return strip[(i + dir + strip.length) % strip.length]
}

export type ClosePlan =
  | { kind: 'none' }
  | { kind: 'only' }
  | { kind: 'close'; cur: ThreadInfo; next: ThreadInfo; busy: boolean; empty: boolean }

/** ⌘W on the open thread: it is archived and the most recently active other live thread opens. The Bot's only thread stays ('only'); an unloaded list or an open thread the list lacks does nothing. `busy`: it is running or queued, so ask first (closing never stops a run). `empty`: no owner message yet, so the server drops the row on leaving it and there is nothing to archive or undo. */
export function planClose(threads: ThreadInfo[] | undefined, currentId: string): ClosePlan {
  const live = (threads ?? []).filter((t) => !t.archived)
  const cur = live.find((t) => t.id === currentId)
  if (!cur) return { kind: 'none' }
  const next = live.filter((t) => t.id !== currentId).sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]
  if (!next) return { kind: 'only' }
  return { kind: 'close', cur, next, busy: cur.state !== 'idle', empty: !cur.title }
}

// ---- client store: SSE `threads` frames and fetches land here ----
const lists = new Map<string, ThreadInfo[]>()
const subs = new Set<() => void>()
export function setThreads(agentId: string, list: ThreadInfo[]): void {
  lists.set(agentId, list)
  subs.forEach((f) => f())
}
export const threadsOf = (agentId: string): ThreadInfo[] => lists.get(agentId) ?? []
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))

/** A Bot's threads (undefined until the first load). Refetches when the open chat changes, which also covers missed frames. */
export function useThreads(agentId: string, openSession: string): ThreadInfo[] | undefined {
  const list = useSyncExternalStore(subscribe, () => lists.get(agentId))
  useEffect(() => {
    let off = false
    api.threads(agentId).then((l) => { if (!off) setThreads(agentId, l) }).catch(() => {})
    return () => { off = true }
  }, [agentId, openSession])
  return list
}

/** Is this thread running? undefined until the Bot's thread list has loaded (callers fall back to the Bot's status). Threads of a Bot run at the same time, so the Bot's status alone says nothing about one chat. */
export function useThreadState(agentId: string, sessionId: string): ThreadInfo['state'] | undefined {
  return useSyncExternalStore(subscribe, () => lists.get(agentId)?.find((t) => t.id === sessionId)?.state)
}
