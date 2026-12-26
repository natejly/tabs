import { useSyncExternalStore } from 'react'
import type { SseChannelMap } from '@boathouse/protocol'
import { itemId } from './stage'
import { botWebKeyOfTab } from './botWeb'

/**
 * Pages a Bot or a coding session opened in the app's browser, and whether the owner should see them: one record per session (`s:<id>`) or Bot chat (`b:<id>`).
 * The rules are `stepPage` (pure); lib/useAgentPages.ts applies them to what is on screen. In memory only: a reload ends the pages too.
 */
export interface AgentPage {
  key: string
  agentId: string
  sessionId?: string
  /** The Stage item (a `botweb` tab) the agent is on, and the one it was on before (swapped out of the view, it stays a tab). */
  item: string
  prev?: string
  site: string
  /** The owner's page view for this key should be up whenever the session or Bot is on screen. */
  want: boolean
  /** Opened and not yet shown: the mark on its row. */
  pending: boolean
  /** It was on screen beside its session or Bot at the last look: leaving now is the owner's doing. */
  seen: boolean
  floated: boolean
  /** The owner closed, hid or moved the page while the agent was on this site. */
  dismissed?: string
}

type Opened = SseChannelMap['agentpage']

export function openedPage(old: AgentPage | undefined, ev: Opened, item: string): AgentPage {
  const key = ev.sessionId ? `s:${ev.sessionId}` : `b:${ev.agentId}`
  const base = { key, agentId: ev.agentId, ...(ev.sessionId ? { sessionId: ev.sessionId } : {}), item, site: ev.site }
  if (old?.dismissed === ev.site) return { ...old, ...base }
  const moved = !!old && old.item !== item
  return { ...base, ...(moved ? { prev: old.item } : {}), want: old?.want ?? false, pending: true, seen: moved ? false : old?.seen ?? false, floated: moved ? false : old?.floated ?? false }
}

export interface PageView { onScreen: boolean; /** In a pane or the floating player right now. */ visible: boolean; floating: boolean; /** The floating player now holds some other page (an agent's doing, not the owner's). */ replaced: boolean }

/** The next record, and whether to put the page up now. */
export function stepPage(p: AgentPage, v: PageView): { next: AgentPage; show: boolean } {
  let n = { ...p, floated: v.floating }
  if (p.floated && !v.floating && !v.replaced) n = { ...n, want: false, pending: false, seen: false, dismissed: p.site } // docked or closed from the player
  if (!v.onScreen) return { next: { ...n, seen: false, pending: v.visible ? false : n.pending }, show: false }
  if (v.visible) {
    const moved = n.dismissed === p.site && p.floated && !v.floating // just docked: still the owner's move
    return { next: { ...n, want: !moved, pending: false, seen: true, ...(moved ? {} : { dismissed: undefined }) }, show: false }
  }
  if (p.seen && !p.pending) return { next: { ...n, want: false, seen: false, dismissed: p.site }, show: false }
  return { next: n, show: n.pending || n.want }
}

let state: ReadonlyMap<string, AgentPage> = new Map()
const subs = new Set<() => void>()
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))
export function setAgentPage(p: AgentPage): void {
  const old = state.get(p.key)
  if (old && JSON.stringify(old) === JSON.stringify(p)) return
  state = new Map(state).set(p.key, p); subs.forEach((f) => f())
}
export const useAgentPageList = (): ReadonlyMap<string, AgentPage> => useSyncExternalStore(subscribe, () => state)
export const agentPageOf = (key: string): AgentPage | undefined => state.get(key)

/** From the event stream. A page in another window, or in the hidden browser, has no tab here: nothing to do. */
export function agentPageOpened(ev: Opened): void {
  const webKey = botWebKeyOfTab(ev.agentId, ev.tabId)
  if (!webKey) return
  setAgentPage(openedPage(state.get(ev.sessionId ? `s:${ev.sessionId}` : `b:${ev.agentId}`), ev, itemId('botweb', webKey)))
}

/** The tab `item` is gone. `byAgent`: the agent or the app closed it, which dismisses nothing. */
export function agentPageClosed(item: string, byAgent = true): void {
  for (const p of state.values()) {
    if (p.prev === item) setAgentPage({ ...p, prev: undefined })
    if (p.item === item) setAgentPage({ ...p, item: '', want: false, pending: false, seen: false, floated: false, ...(byAgent ? {} : { dismissed: p.site }) })
  }
}

/** Whether a session's or Bot's row should say it has a page open that the owner has not seen. */
const pendingKey = (f: (p: AgentPage) => boolean) => [...state.values()].some((p) => p.pending && f(p))
export const useSessionHasPage = (sessionId: string): boolean => useSyncExternalStore(subscribe, () => pendingKey((p) => p.sessionId === sessionId))
export const useBotHasPage = (agentId: string): boolean => useSyncExternalStore(subscribe, () => pendingKey((p) => p.agentId === agentId))
