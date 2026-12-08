import { openWebTab, setWebUrl, webUrlOf } from './webTab'
import { addPin, pinItemId, removePin, type PinnedSite } from './pinnedSites'
import { stageDispatch, stageGet } from './stage'
import { attachPage, webGuestOf } from './pageAttach'
import { emit } from './bus'
import { frontSite, loadSite, unloadSite } from './pinnedWorkspace'
import { rememberWebBot } from './webTab'

/** Click a pinned site: its workspace comes to the front (loading it the first time), the whole content area. Never touches a Bot's chat or tabs. */
export function openPinned(p: PinnedSite, setView: (v: 'site') => void): void {
  setWebUrl(p.id, p.url) // the page loads from its last address
  frontSite(p.id)
  setView('site')
}

/** Pin an open tab: the pin becomes its own workspace and the tab leaves the Bot's tab strip (the page loads again there, from its address). */
export function pinTab(tab: { id: string; ref: string; title: string }): boolean {
  const url = webUrlOf(tab.ref)
  if (!url || !addPin({ id: tab.ref, url, title: tab.title })) return false
  stageDispatch({ t: 'close', id: tab.id })
  return true
}

/** "Send to <Bot>'s workspace": the pin goes away and the page opens as a normal tab in that Bot's workspace (it loads again from its last address). */
export function sendPinned(p: PinnedSite, botId: string, select: (id: string) => void): void {
  removePin(p.id); unloadSite(p.id)
  openWebTab(botId, p.url)
  select(botId)
}

/** "Ask a Bot about this page": the page rides on the Bot's composer as context. The tab is not handed over, and the Bot gets no access to the pinned workspace. */
export async function askPinned(p: PinnedSite, botId: string, select: (id: string) => void, toast: (m: string) => void): Promise<void> {
  const id = pinItemId(p.id)
  loadSite(p.id)
  for (let i = 0; i < 80 && webGuestOf(id) === null; i++) await new Promise((r) => setTimeout(r, 100)) // an unopened workspace is loading in the background
  if (!(await attachPage(botId, id))) { toast('This page could not be attached'); return }
  rememberWebBot(botId)
  select(botId); emit('focus-composer', { at: Date.now() })
}

/** The Stage item an older build kept for a pinned site (so pins made before workspaces move out of the tab set once). */
export const strayPinTab = (p: PinnedSite): boolean => stageGet().items.some((i) => i.id === pinItemId(p.id))
