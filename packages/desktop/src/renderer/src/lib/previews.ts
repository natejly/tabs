import { useSyncExternalStore } from 'react'

// Newest owner/assistant text per Bot (sidebar preview). Outside the AppState context: it changes on every streamed frame,
// and a context value that changes 10x/s re-renders every useApp() consumer. Subscribers are per Bot.

let map: Record<string, string> = {}
const subs = new Map<string, Set<() => void>>()
const wake = (id: string) => subs.get(id)?.forEach((f) => f())

/** No-op when the text is unchanged (a frame that only touched other fields). */
export function setPreview(agentId: string, text: string): void {
  if (map[agentId] === text) return
  map = { ...map, [agentId]: text }
  wake(agentId)
}

/** Replace all (the boot/reconnect snapshot): wakes only the Bots whose text changed. */
export function replacePreviews(all: Record<string, string>): void {
  const prev = map
  map = all
  for (const id of new Set([...Object.keys(prev), ...Object.keys(all)])) if (prev[id] !== all[id]) wake(id)
}

export const getPreview = (agentId: string): string | undefined => map[agentId]

export function subscribePreview(agentId: string, cb: () => void): () => void {
  let set = subs.get(agentId)
  if (!set) subs.set(agentId, (set = new Set()))
  set.add(cb)
  return () => { set!.delete(cb); if (!set!.size) subs.delete(agentId) }
}

export function usePreview(agentId: string): string | undefined {
  return useSyncExternalStore((cb) => subscribePreview(agentId, cb), () => map[agentId])
}

/** Test hook. */
export const resetPreviews = (): void => { map = {}; subs.clear() }
