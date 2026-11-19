import type { ChatPrefs, ChatPrefsView } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useAppOptional } from '../context'
import { api } from '../api'

/**
 * This chat's own model and effort, one entry per Bot, shared by the model chip and the effort chip.
 * The server owns it (it survives reload and restart); here it is only fetched on first use and replaced by each PUT's answer.
 */
const cache = new Map<string, ChatPrefsView>()
const subs = new Set<() => void>()
const inflight = new Set<string>()
const notify = () => subs.forEach((f) => f())

export function loadChatPrefs(agentId: string, force = false): void {
  if (!force && cache.has(agentId)) return
  if (inflight.has(agentId)) return
  inflight.add(agentId)
  api.chatPrefs(agentId).then((v) => { cache.set(agentId, v); notify() }).catch(() => {}).finally(() => inflight.delete(agentId))
}

type Patch = { [K in keyof ChatPrefs]: ChatPrefs[K] | null }
/** Write a pick (null clears it) and share the server's answer with every chip. */
export async function setChatPrefs(agentId: string, patch: Patch): Promise<void> { cache.set(agentId, await api.setChatPrefs(agentId, patch)); notify() }

/** The chat's picks (undefined until the first answer) and a setter that rejects with the server's message. */
export function useChatPrefs(agentId: string): { prefs: ChatPrefsView | undefined; set(patch: Patch): Promise<void>; reset(): Promise<void> } {
  const prefs = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => cache.get(agentId))
  useEffect(() => loadChatPrefs(agentId), [agentId])
  // The fallbacks it shows (the Bot's model, the Settings effort) are the server's view of them: refetch when either changes, so the chips never show a stale default.
  const app = useAppOptional()
  const dep = `${app?.agents.find((a) => a.id === agentId)?.model ?? ''}|${app?.settings.model ?? ''}|${app?.settings.effort ?? ''}`
  const first = useRef(dep)
  useEffect(() => { if (first.current !== dep) { first.current = dep; loadChatPrefs(agentId, true) } }, [dep, agentId])
  const set = useCallback((patch: Patch) => setChatPrefs(agentId, patch), [agentId])
  const reset = useCallback(() => set({ model: null, effort: null }), [set])
  return { prefs, set, reset }
}

/** Test and sign-out hook: forget what was fetched. */
export const forgetChatPrefs = (): void => { cache.clear(); notify() }
