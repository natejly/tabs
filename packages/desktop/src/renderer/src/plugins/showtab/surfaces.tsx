import { useEffect, type FC } from 'react'
import { STAGE_LAYOUTS, type StageOpen } from '@boathouse/protocol'
import { t } from '../../../../shared/i18n'
import { useApp } from '../../context'
import { on } from '../../lib/bus'
import { POP_APP } from '../../lib/popScope'
import { req } from '../../api'
import { closeItem } from '../../lib/closeItem'
import { itemId, openItem, setLayout, shownIds, stageDispatch, stageGet, type OpenItem, type StageItem } from '../../lib/stage'
import { showToast } from '../../lib/toast'
import { newWebTab, webUrlOf } from '../../lib/webTab'
import { findOpen, inFront, itemOfOpen, pickSessionTab, placeFor, sessionTabs } from './plan'

const typingInStage = (): boolean => { const a = document.activeElement; return !!a && !a.closest('.chat') && (a.matches('input, textarea, webview, iframe, [contenteditable="true"]') || !!a.closest('.xterm')) }

const webAddr = (i: StageItem): string => (i.kind === 'web' ? webUrlOf(i.ref) : i.kind === 'browser' ? i.ref : '')
/** What each coding session's agent opened this run (tab ids): with what sits beside it, the only tabs it may list, focus or close. */
const openedBy = new Map<string, Set<string>>()

type Env = { selectedId: string | null; view: string; agents: { id: string; currentSessionId: string; name?: string; status?: string }[] }
/** A request from a coding session's own agent: it lands beside that session's tab and reaches only that session's tabs (plan.ts sessionTabs). Keyboard focus stays in the message box. */
function forSession(o: StageOpen, sid: string, env: Env): void {
  const st = stageGet(), own = st.items.find((i) => i.kind === 'code' && i.ref === sid), botId = own?.botId ?? o.agentId
  const opened = openedBy.get(sid) ?? openedBy.set(sid, new Set()).get(sid)!
  const mine = (): StageItem[] => sessionTabs(stageGet(), sid, opened)
  if (o.kind === 'list') {
    const cur = stageGet()
    const tabs = mine().map((i) => ({ id: i.id, title: i.title, kind: i.kind, ...(webAddr(i) ? { url: webAddr(i) } : {}), focused: cur.current === i.id, beside: !!own && !!cur.split?.ids.includes(i.id) && cur.split.ids.includes(own.id) }))
    void req('POST', '/api/showtab/tabs', { requestId: o.ref, tabs }).catch(() => {})
    return
  }
  /** Puts `item` where the session's requests go; false = it only joined the strip. `asked`: the owner pressed Show. */
  const put = (item: OpenItem, split: boolean, asked = false): boolean => {
    const now = stageGet(), group = own && now.split?.ids.includes(own.id) ? now.split.ids : []
    const partner = now.items.find((i) => i.id !== own?.id && group.includes(i.id))
    const a = document.activeElement
    // Typing to this session is fine; typing to a second session beside it is not (the split would replace that one).
    const typing = typingInStage() && !(a?.closest('.ct-composer') && partner?.kind !== 'code')
    const where = asked ? (own ? 'beside' : 'front') : placeFor({ mine: botId === env.selectedId, chatView: env.view === 'chat', hasTab: !!own, onScreen: !!own && shownIds(now).includes(own.id), roomBeside: group.length <= 2 && !document.querySelector('.chat-stage[data-narrow]'), typing })
    if (where === 'back') { openItem(item, { focus: false }); return false }
    if (where === 'front' || !own) { openItem(item); return true }
    // split=false never takes the session's place: only a tab already beside it is focused, any other waits in the strip until the owner presses Show.
    if (!split) { const show = asked || group.includes(item.id ?? itemId(item.kind, item.ref, item.botId)); openItem(item, { focus: show }); return show }
    if (now.current !== own.id) stageDispatch({ t: 'focus', id: own.id }) // beside pairs with the tab in view: make that the session, so a second open replaces the tool tab, never the session
    openItem(item, { beside: true })
    return true
  }
  if (o.kind === 'find' || o.kind === 'close') {
    const tab = pickSessionTab(mine(), o.ref, stageGet().mru, webAddr)
    if (!tab) { showToast(t('No tab of this session matches {words}.', { words: o.title }), { id: 'showtab:find' }); return }
    if (o.kind === 'find') { if (!put({ ...tab }, o.split !== false)) showToast(t('{title} is waiting in the tab strip.', { title: tab.title }), { id: 'showtab:find', action: { label: t('Show'), run: () => void put({ ...tab }, o.split !== false, true) } }); return }
    if (tab.dirty) { showToast(t('{title} has unsaved changes, so it stays open.', { title: tab.title }), { id: 'showtab:close' }); return }
    opened.delete(tab.id)
    void closeItem(tab.id, { agents: env.agents, toast: showToast }).catch(() => {})
    return
  }
  let item: OpenItem | null
  if (o.kind === 'web') {
    const have = mine().find((i) => i.kind === 'web' && webUrlOf(i.ref) === o.ref) // the same address is one tab
    item = have ? { ...have } : newWebTab(botId, o.ref)
  } else item = itemOfOpen(o)
  if (!item) return
  item.botId = botId
  const id = item.id ?? itemId(item.kind, item.ref, item.botId), isNew = !st.items.some((i) => i.id === id)
  if (isNew && own) item.opener = own.id // sits right after the session in the strip
  if (isNew) opened.add(id) // a tab the owner already had is not the agent's to close
  if (!put(item, o.split !== false)) showToast(`${env.agents.find((a) => a.id === o.agentId)?.name ?? t('A Bot')} ${t('opened')} ${item.title}`, { id: `showtab:${o.kind}:${o.ref}`, action: { label: t('Show'), run: () => void put(item, true, true) } })
}

function ShowTabHost() {
  const { selectedId, view, agents, select } = useApp()
  useEffect(() => on('stage:open', (d) => {
    const o = d as StageOpen
    if (POP_APP || !o) return // a pop-out shows its one thing
    if (o.sessionId) return forSession(o, o.sessionId, { selectedId, view, agents })
    const front = inFront({ mine: o.agentId === selectedId, chatView: view === 'chat', typingInStage: typingInStage() })
    if (o.kind === 'layout') { const l = STAGE_LAYOUTS[o.ref as keyof typeof STAGE_LAYOUTS]; if (l && front) setLayout(l); return }
    const open = o.kind === 'find' && typeof o.ref === 'string' ? findOpen(stageGet().items, o.agentId, o.ref, stageGet().mru, (i) => (i.kind === 'web' ? webUrlOf(i.ref) : i.kind === 'browser' ? i.ref : '')) : undefined
    if (o.kind === 'find' && !open) { showToast(t('No open tab matches {words}.', { words: o.title }), { id: 'showtab:find' }); return }
    const item = open ? { ...open } : itemOfOpen(o)
    if (!item) return
    // A coding session's own tab may belong to another Bot's strip than its home Bot's: open beside it.
    const sid = o.kind === 'codeview' ? o.ref.split(':')[1] : undefined
    const home = sid ? stageGet().items.find((i) => i.kind === 'code' && i.ref === sid)?.botId : undefined
    if (home) item.botId = home
    const focus = inFront({ mine: item.botId === selectedId, chatView: view === 'chat', typingInStage: typingInStage() })
    openItem(item, { focus, ...(o.split && focus ? { beside: true } : {}) })
    if (!focus) showToast(`${agents.find((a) => a.id === o.agentId)?.name ?? t('A Bot')} ${t('opened')} ${item.title}`, { id: `showtab:${o.kind}:${o.ref}`, action: { label: t('Show'), run: () => { select(item.botId); openItem(item) } } })
  }), [selectedId, view, agents, select])
  return null
}
export const panels: Record<string, FC> = { host: ShowTabHost }
