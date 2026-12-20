import { req } from '../api'
import { webLabel } from '../../../shared/webUrl'
import type { PageContext } from './pageContext'
import { setPageContext } from './pageContext'
import { webUrlOf } from './webTab'
import { stageGet, type StageItem, type StageState } from './stage'
import type { PickedElement } from '../../../shared/pickElement'
import type { Annotation } from '../../../shared/annotate'
import { fileSourceOf } from './htmlPage'
import { pinOfItem } from './pinnedSites'

/**
 * Attach an open Browser tab (or a Bot's browser tab) to any chat as a page chip. The title, address and selection always travel; the page text
 * only when the tab is showing (its page is loaded in a pane) and the owner leaves "Include page text" on. Text is read in main (main/web.ts).
 */
/** A browser page dragged from the switcher onto a chat's composer attaches it (dataTransfer carries the Stage item id). */
export const PAGE_MIME = 'application/x-boathouse-page'
/** The page's icon dragged onto a Bot in the rail opens the hand-off sheet for that Bot (dataTransfer carries the Stage item id). */
export const HAND_MIME = 'application/x-boathouse-handpage'
export interface OpenPage { tabId: string; kind: 'web' | 'browser'; botId: string; title: string; host: string; url: string }

/** A showing Browser tab registers how to reach its page (the webview's id); background tabs have no page loaded, so they have none. */
const views = new Map<string, () => number | null>()
export function registerWebView(tabId: string, guest: () => number | null): () => void {
  views.set(tabId, guest)
  return () => { if (views.get(tabId) === guest) views.delete(tabId) }
}
/** The webview id of a showing page (null when it is not loaded). */
export const webGuestOf = (tabId: string): number | null => views.get(tabId)?.() ?? null
const hostOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, '') } catch { return '' } }

/** Browser tabs that have an address, and Bot browser tabs opened on one (a Bot browser's live address needs the server; see `pageFromTab`). */
export function openPages(s: StageState = stageGet(), st?: Parameters<typeof webUrlOf>[1]): OpenPage[] {
  const out: OpenPage[] = []
  for (const t of s.items) {
    if (t.kind === 'web') {
      const url = webUrlOf(t.ref, st)
      if (url) out.push({ tabId: t.id, kind: 'web', botId: t.botId, title: t.title && t.title !== 'New page' ? t.title : webLabel(url), host: hostOf(url), url })
    } else if (t.kind === 'browser') out.push({ tabId: t.id, kind: 'browser', botId: t.botId, title: 'Browser', host: /^https?:\/\//i.test(t.ref) ? hostOf(t.ref) : '', url: /^https?:\/\//i.test(t.ref) ? t.ref : '' })
  }
  return out
}
/** "Title, host" for menus and chips. */
export const pageLabel = (p: Pick<OpenPage, 'title' | 'host'>): string => (p.host && p.title !== p.host ? `${p.title} · ${p.host}` : p.title)

const NOTE_HIDDEN = 'Page text is read while the page is showing. Open it on the Stage to include it.'

/** A pinned site's workspace is not a Stage item: this stands in for it (an Ask from its tile reads the page the same way). */
const pinnedTab = (id: string): StageItem | undefined => { const p = pinOfItem(id); return p ? { id, kind: 'web', botId: '', ref: p.id, title: p.title } : undefined }

/** Builds the chip for a tab: address, title, selection and (when asked and possible) text. Returns null when the tab has no address to share. */
export async function pageFromTab(tabId: string, includeText = true): Promise<PageContext | null> {
  const tab = stageGet().items.find((t) => t.id === tabId) ?? pinnedTab(tabId)
  if (!tab) return null
  if (tab.kind === 'browser') { // the Bot's own browser: its address from the server; the Bot already has the page, so no text
    const at = /^https?:\/\//i.test(tab.ref) ? tab.ref : ''
    const live = await req<{ browsers: { agentId: string; url: string }[] }>('GET', '/api/boathouse-browser/status').then((r) => r.browsers.find((b) => b.agentId === tab.botId)?.url ?? '').catch(() => '')
    const url = live || at
    return url ? { title: webLabel(url), url, note: 'This is a Bot browser page: only its address is attached.' } : null
  }
  if (tab.kind !== 'web') return null
  const known = webUrlOf(tab.ref)
  const base: PageContext = { title: tab.title && tab.title !== 'New page' ? tab.title : webLabel(known), url: known }
  if (!known) return null
  const guest = views.get(tabId)?.() ?? null
  if (guest === null) return { ...base, note: NOTE_HIDDEN }
  const r = await window.desktop.web?.pageText(guest).catch(() => null)
  if (!r || !r.ok) return { ...base, note: r && !r.ok ? r.error : 'The page text could not be read.' }
  return {
    title: r.title || base.title, url: fileSourceOf(tab.ref) ? known : r.url || known, // a file page is known by its file, never by its private page address
    ...(r.selection ? { selection: r.selection } : {}),
    ...(includeText && r.text ? { text: r.text, include: true, ...(r.truncated ? { truncated: true } : {}) } : {}),
    ...(includeText && !r.text ? { note: 'This page has no readable text.' } : {}),
  }
}

/** Put a tab's page on `botId`'s composer. Resolves false when there was nothing to attach. */
export async function attachPage(botId: string, tabId: string, element?: PickedElement, annotation?: Annotation): Promise<boolean> {
  const c = await pageFromTab(tabId)
  if (!c) return false
  const same = !element || element.url === c.url // the tab moved on between the pick and now: the element belongs to the old page, so it is dropped
  setPageContext(botId, same ? { ...c, ...(element ? { element } : {}), ...(annotation ? { annotation } : {}) } : c)
  return true
}
