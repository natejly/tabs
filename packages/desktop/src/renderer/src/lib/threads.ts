import type { ThreadInfo } from '@boathouse/protocol'
import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api'

export const MAIN_LABEL = 'Main chat'
export const threadTitle = (t: ThreadInfo): string => (t.main ? MAIN_LABEL : t.title || 'New thread')
/** A Bot's Main chat in its thread list. */
export const mainOf = (threads: ThreadInfo[] | undefined): ThreadInfo | undefined => threads?.find((t) => t.main && !t.archived)
/** Thread an open request lands on: `sessionId` when it is a live side thread of this Bot (an archived one counts: opening it brings it back), else the Main chat (a rail click, a Bot message, or an unknown thread). */
export const routeTarget = (threads: ThreadInfo[] | undefined, sessionId: string | undefined, fallback: string): string => (sessionId && threads?.some((t) => t.id === sessionId) ? sessionId : mainTarget(threads, fallback))
/** Thread a rail click opens: the Main chat, or `fallback` (the Bot's open one) while the list has none. */
export const mainTarget = (threads: ThreadInfo[] | undefined, fallback: string): string => mainOf(threads)?.id ?? fallback

/** At most this many tabs; narrower windows show fewer (never under TAB_MIN). */
export const TAB_MAX = 5
export const TAB_MIN = 2
/** Room one tab is budgeted, gap included. Tabs shrink and ellipsize a little past this, so a rough figure is enough. */
export const TAB_SLOT = 136

/** How many tabs fit in `avail` px: as many as fit, between TAB_MIN and TAB_MAX. */
export const tabBudget = (avail: number): number => Math.max(TAB_MIN, Math.min(TAB_MAX, Math.floor(avail / TAB_SLOT)))

/** Needs the owner's eyes: running, queued behind another run, or a reply/approval card waiting. */
export const needsAttention = (t: ThreadInfo): boolean => t.state !== 'idle' || t.unread || t.approval

/** What a status dot shows: running (Bot-color pulse), needs you (amber: queued, unread reply, or an approval waiting), or nothing. */
export type ThreadStatus = 'working' | 'needs'
export const threadStatus = (t: ThreadInfo): ThreadStatus | undefined => (t.state === 'working' ? 'working' : t.state === 'queued' || t.unread || t.approval ? 'needs' : undefined)
export const STATUS_LABEL: Record<ThreadStatus, string> = { working: 'Running', needs: 'Needs you' }

/** Pinned first, then the owner's order (unplaced threads trail, by creation). */
export const byTabOrder = (a: ThreadInfo, b: ThreadInfo): number => Number(b.pinned) - Number(a.pinned) || a.order - b.order || a.createdAt - b.createdAt

/**
 * Tabs: pinned threads (always), the open thread, then threads that are running or want the owner, then the most recently active, up to `budget`.
 * Shown pinned-first in the owner's order so tabs hold their places while you click. Everything else (and archived) is only in the Mod T page and the Mod N box.
 * `all` is every live thread in that same stable order (what Mod Shift [ / ] cycles through).
 */
export function splitThreads(threads: ThreadInfo[], currentId: string, budget = TAB_MAX): { strip: ThreadInfo[]; more: ThreadInfo[]; archived: ThreadInfo[]; all: ThreadInfo[] } {
  const byActivity = (a: ThreadInfo, b: ThreadInfo) => b.lastActivityAt - a.lastActivityAt
  const live = threads.filter((t) => !t.archived)
  const sorted = [...live].sort(byActivity)
  const rest = sorted.filter((t) => t.id !== currentId && !t.pinned)
  const ranked = [...live.filter((t) => t.id === currentId), ...rest.filter(needsAttention), ...rest.filter((t) => !needsAttention(t))]
  const keep = new Set([...live.filter((t) => t.pinned).map((t) => t.id), ...ranked.slice(0, Math.max(1, budget)).map((t) => t.id)])
  return {
    strip: live.filter((t) => keep.has(t.id)).sort(byTabOrder),
    more: live.filter((t) => !keep.has(t.id)).sort(byActivity),
    archived: threads.filter((t) => t.archived).sort(byActivity),
    all: [...live].sort(byTabOrder),
  }
}

/** Main first (labeled by the caller), then the rest by recent activity. */
export const mainFirst = (threads: ThreadInfo[]): ThreadInfo[] => [...threads].sort((a, b) => Number(!!b.main) - Number(!!a.main) || b.lastActivityAt - a.lastActivityAt)

/** `ids` with `id` moved to sit where `before` is (before it when dragged left, after it when dragged right: the dropped tab takes the target's place). */
export function moveBefore(ids: string[], id: string, before: string): string[] {
  const from = ids.indexOf(id), to = ids.indexOf(before)
  if (from < 0 || to < 0 || from === to) return ids
  const out = ids.filter((x) => x !== id)
  out.splice(out.indexOf(before) + (from < to ? 1 : 0), 0, id)
  return out
}

export type PanelGroup = { label: 'Pinned' | 'Today' | 'Yesterday' | 'Earlier'; rows: ThreadInfo[] }
const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }
/** Panel groups for live threads: Pinned, then by last activity day (newest first). Empty groups are left out. */
export function groupThreads(live: ThreadInfo[], now: number): PanelGroup[] {
  const today = dayStart(now), yesterday = dayStart(today - 1)
  const g: PanelGroup[] = (['Pinned', 'Today', 'Yesterday', 'Earlier'] as const).map((label) => ({ label, rows: [] }))
  for (const t of [...live].sort((a, b) => b.lastActivityAt - a.lastActivityAt)) {
    const at = dayStart(t.lastActivityAt)
    g[t.pinned ? 0 : at >= today ? 1 : at >= yesterday ? 2 : 3]!.rows.push(t)
  }
  return g.filter((x) => x.rows.length)
}

export type ThreadFilter = 'all' | 'running' | 'needs'
export const matchesFilter = (t: ThreadInfo, f: ThreadFilter): boolean => f === 'all' || threadStatus(t) === (f === 'running' ? 'working' : 'needs')

/** The thread after/before `id` in `strip`, wrapping; undefined when there is nowhere to go. */
export function stepThread(strip: ThreadInfo[], id: string, dir: 1 | -1): ThreadInfo | undefined {
  if (strip.length < 2) return undefined
  const i = strip.findIndex((t) => t.id === id)
  return strip[(i + dir + strip.length) % strip.length]
}

export type ClosePlan =
  | { kind: 'none' }
  | { kind: 'only' }
  | { kind: 'main' }
  | { kind: 'close'; cur: ThreadInfo; next: ThreadInfo; busy: boolean; empty: boolean }

/** ⌘W on the open thread: it is archived and the most recently active other live thread opens. The Main chat only closes its tab ('main'); a side thread with no other live thread stays ('only', legacy lists without a Main); an unloaded list or an open thread the list lacks does nothing. `busy`: it is running or queued, so ask first (closing never stops a run). `empty`: no owner message yet, so the server drops the row on leaving it and there is nothing to archive or undo. */
export function planClose(threads: ThreadInfo[] | undefined, currentId: string): ClosePlan {
  const live = (threads ?? []).filter((t) => !t.archived)
  const cur = live.find((t) => t.id === currentId)
  if (!cur) return { kind: 'none' }
  if (cur.main) return { kind: 'main' } // the Main chat is never archived: closing it only closes its tab
  const next = live.filter((t) => t.id !== currentId).sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]
  if (!next) return { kind: 'only' }
  return { kind: 'close', cur, next, busy: cur.state !== 'idle', empty: !cur.title }
}

// ---- client store: SSE `threads` frames and fetches land here ----
const lists = new Map<string, ThreadInfo[]>()
const subs = new Set<() => void>()
let tick = 0
export function setThreads(agentId: string, list: ThreadInfo[]): void {
  lists.set(agentId, list)
  tick++
  subs.forEach((f) => f())
}
export const threadsOf = (agentId: string): ThreadInfo[] => lists.get(agentId) ?? []
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))

/** Re-renders on any Bot's thread list change (the workbench strip shows threads of every Bot). */
export const useThreadsTick = (): number => useSyncExternalStore(subscribe, () => tick)
/** Has this Bot's list loaded yet? */
export const threadsLoaded = (agentId: string): boolean => lists.has(agentId)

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
