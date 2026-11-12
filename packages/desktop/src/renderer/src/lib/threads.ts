import type { ThreadInfo } from '@boathouse/protocol'
import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api'

/** Tabs drawn in the strip; older threads wait in the More menu. */
export const STRIP_MAX = 8
export const threadTitle = (t: ThreadInfo): string => t.title || 'New thread'

/**
 * Strip = the open thread plus the most recently active others, shown in creation order (tabs keep their places).
 * More = the rest, newest activity first. Archived threads are only in the menu.
 */
export function splitThreads(threads: ThreadInfo[], currentId: string): { strip: ThreadInfo[]; more: ThreadInfo[]; archived: ThreadInfo[] } {
  const byActivity = (a: ThreadInfo, b: ThreadInfo) => b.lastActivityAt - a.lastActivityAt
  const live = threads.filter((t) => !t.archived)
  const keep = new Set([currentId, ...[...live].sort(byActivity).map((t) => t.id)].slice(0, STRIP_MAX))
  return {
    strip: live.filter((t) => keep.has(t.id)).sort((a, b) => a.createdAt - b.createdAt),
    more: live.filter((t) => !keep.has(t.id)).sort(byActivity),
    archived: threads.filter((t) => t.archived).sort(byActivity),
  }
}

/** The thread after/before `id` in `strip`, wrapping; undefined when there is nowhere to go. */
export function stepThread(strip: ThreadInfo[], id: string, dir: 1 | -1): ThreadInfo | undefined {
  if (strip.length < 2) return undefined
  const i = strip.findIndex((t) => t.id === id)
  return strip[(i + dir + strip.length) % strip.length]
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
