import type { Agent } from '@boathouse/protocol'
import { drivenBy } from './drivenTabs'
import { pinItemId, type PinnedSite } from './pinnedSites'
import { openItem, setLayout, stageDispatch, stageGet } from './stage'
import { setWebUrl } from './webTab'
import { emit } from './bus'

/** The Stage item of a pin, made again from the record when it is gone (a restart that lost it, or a close with ⌘⇧T off): the page loads from the last address. */
export function ensurePinItem(p: PinnedSite, botId: string, focus = false): void {
  if (!botId || stageGet().items.some((i) => i.id === pinItemId(p.id))) return
  setWebUrl(p.id, p.url)
  openItem({ kind: 'web', ref: p.id, botId, title: p.title || p.home }, { focus })
}

/**
 * Click a pinned site: its page fills the main area (Stage in Full, the chat a pull-out like for any page). The same item and webview: it moves into the open chat's tab set
 * (never reloads). A page a Bot is driving opens in that Bot's chat instead, where its banner and Take back are.
 */
export function openPinned(p: PinnedSite, owner: string | undefined, select: (id: string) => void): void {
  const id = pinItemId(p.id)
  const driver = drivenBy(id)
  const target = driver ?? owner
  if (!target) return
  ensurePinItem(p, target)
  const go = () => {
    if (!driver) stageDispatch({ t: 'move', id, botId: target })
    stageDispatch({ t: 'focus', id })
    setLayout('full')
  }
  select(target)
  go()
  setTimeout(go, 60) // the Stage restores the chat's own layout when the open chat changes: this one wins
}

/** "Send to <Bot>'s workspace": the page opens in front and the Bot's hand-over sheet (the same one as the toolbar's Hand to) opens on it, never a silent hand-off. */
export function sendPinned(p: PinnedSite, botId: string, owner: string | undefined, select: (id: string) => void): void {
  openPinned(p, owner, select)
  setTimeout(() => emit('hand-page', { botId, itemId: pinItemId(p.id) }), 250)
}

export const driverOf = (p: PinnedSite, agents: readonly Agent[]): Agent | undefined => agents.find((a) => a.id === drivenBy(pinItemId(p.id)))
