import type { ThreadInfo } from '@boathouse/protocol'
import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api'

/** A Bot has one live chat (its Main chat). Every other row is an old thread: read-only history. */
export const MAIN_LABEL = 'Main chat'
export const threadTitle = (t: ThreadInfo): string => (t.main ? MAIN_LABEL : t.title || 'Old thread')
export const mainOf = (threads: ThreadInfo[] | undefined): ThreadInfo | undefined => threads?.find((t) => t.main)
/** The Messages-style preview of a Bot's list row: one line of the last message in its Main chat and when it came, or null (the row then shows the role). */
export const mainPreview = (threads: ThreadInfo[] | undefined): { text: string; at: number } | null => {
  const m = mainOf(threads)
  const text = m?.lastMessage?.replace(/\s+/g, ' ').trim()
  return m && text ? { text, at: m.lastActivityAt } : null
}
/** The old threads, newest first. */
export const oldThreads = (threads: ThreadInfo[] | undefined): ThreadInfo[] => (threads ?? []).filter((t) => !t.main).sort((a, b) => b.lastActivityAt - a.lastActivityAt)

/** What a status dot shows: running (Bot-color pulse), needs you (amber: queued or an approval waiting), or nothing. */
export type ThreadStatus = 'working' | 'needs'
export const threadStatus = (t: ThreadInfo): ThreadStatus | undefined => (t.state === 'working' ? 'working' : t.state === 'queued' || t.approval ? 'needs' : undefined)
export const STATUS_LABEL: Record<ThreadStatus, string> = { working: 'Running', needs: 'Needs you' }

// ---- client store: SSE `threads` frames and fetches land here ----
const lists = new Map<string, ThreadInfo[]>()
const subs = new Set<() => void>()
let tick = 0
export function setThreads(agentId: string, list: ThreadInfo[]): void {
  lists.set(agentId, list)
  tick++
  subs.forEach((f) => f())
}
/** After a stream reconnect the `threads` frames missed meanwhile are gone: re-read every loaded list so a thread's busy state (and the streaming dots) cannot stay stuck on. */
export function refetchThreads(): void {
  for (const id of [...lists.keys()]) api.threads(id).then((l) => setThreads(id, l)).catch(() => {})
}
export const threadsOf = (agentId: string): ThreadInfo[] => lists.get(agentId) ?? []
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))

/** Re-renders on any Bot's chat list change. */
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
