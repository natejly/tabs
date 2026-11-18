import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Agent } from '@boathouse/protocol'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { HAND_MIME, PAGE_MIME } from '../lib/pageAttach'
import { usePendingApprovals } from '../lib/botApprovals'
import { pendingForTab, useBrowserStates } from '../lib/browserStates'
import { feedStateOf, useBrowserFeed } from '../lib/browserFeed'
import { groupTabs, isBotPage, lit, moveTab, orderSnapshot, setOrder, sortByOrder, stripTabs, subscribeOrder } from '../lib/browserTabs'
import { botWebKeyOfTab, useBotWeb } from '../lib/botWeb'
import { itemId, openItem, stageDispatch, useStage, type StageItem } from '../lib/stage'
import { emit } from '../lib/bus'
import { tabIcon, tabTitle } from '../lib/tabKinds'
import { isHanded, webUrlOf } from '../lib/webTab'
import { Avatar, Button, MenuTrigger, type MenuEntry } from '../ui'
import { useWebBar } from '../lib/webBar'
import { Favicon } from './Favicon'
import { LayerPortal } from './BotWebHost'
import { Icon, type IconName } from './icons'
import { useCloseItem } from './useCloseItem'
import './browserstrip.css'

/** The tabs to draw (your pages and this Bot's, in the owner's order) and the one lit. */
export function useStripTabs(bots: ReadonlySet<string>): { tabs: StageItem[]; active: string | null } {
  const st = useStage()
  const ord = useSyncExternalStore(subscribeOrder, orderSnapshot)
  return useMemo(() => {
    const tabs = groupTabs(sortByOrder(stripTabs(st.items, bots, isHanded), ord))
    return { tabs, active: lit(st.current, st.items, tabs, (b) => { const k = botWebKeyOfTab(b, feedStateOf(b)?.tabId); return k ? itemId('botweb', k) : undefined }) }
  }, [st.items, st.current, bots, ord])
}

const BS_MIME = 'application/x-boathouse-tab'
/** The icon of a panel tab. */
export const PANE_ICON: Record<string, IconName> = { Details: 'info', Computer: 'computer', Library: 'library', Context: 'brain', Meetings: 'calendar', Subagents: 'sparkle' }

/** One tab. A Bot's page shows the Bot's face; while the Bot drives it the tab gets a Bot-colored underline and a lock (only that tab: yours stay fully usable). */
function Tab({ item, on, onDropTab, onClose, onMenu }: { item: StageItem; on: boolean; onDropTab(from: string, before: string): void; onClose(): void; onMenu(el: HTMLElement): void }) {
  const { agents } = useApp()
  const bot = item.kind === 'botweb' || item.kind === 'browser' ? agents.find((a) => a.id === item.botId) : undefined
  const { state } = useBrowserFeed(item.botId, !!bot)
  const { entries, held } = useBotWeb()
  const entry = item.kind === 'botweb' ? entries.find((e) => e.key === item.ref) : undefined
  const acted = item.kind === 'browser' || (!!state?.tabId && entry?.wc !== undefined && state.tabId === `t${entry.wc}`)
  const working = bot?.status === 'working' || bot?.status === 'thinking'
  const driving = !!bot && working && acted && !(entry ? held[entry.key] : state?.held)
  const yours = !!bot && (entry ? !!held[entry.key] : !!state?.held) // you took this tab: the Bot waits
  const { done, unread } = useBrowserStates()
  const pending = usePendingApprovals()
  const needs = !!bot && !!pendingForTab(pending, item.botId, entry?.wc !== undefined ? `t${entry.wc}` : undefined, acted) // the Bot is waiting on you in this tab
  const url = item.kind === 'web' ? webUrlOf(item.ref) || undefined : undefined
  const title = tabTitle(item)
  const bar = useWebBar(on && item.kind === 'web' ? item.id : null)
  const host = (() => { try { return new URL(url ?? '').host.replace(/^www\./, '') } catch { return '' } })()
  const rest = (() => { try { const u = new URL(url ?? ''); return `${u.pathname === '/' ? '' : u.pathname}${u.search}` } catch { return '' } })()
  return (
    <div className={`bs-tab bot-scope${on ? ' on' : ''}${bar ? ' field' : ''}`} style={botStyleOf(bot)} data-tab-id={item.id} data-kind={item.kind} data-driving={driving || undefined} data-needs={needs || undefined} data-done={done[item.id] || undefined} data-unread={unread[item.id] || undefined}
      onContextMenu={(e) => { e.preventDefault(); onMenu(e.currentTarget) }}
      draggable onDragStart={(e) => { e.dataTransfer.setData(BS_MIME, item.id); e.dataTransfer.setData(PAGE_MIME, item.id); if (item.kind === 'web') e.dataTransfer.setData(HAND_MIME, item.id); e.dataTransfer.effectAllowed = 'copyMove' }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(BS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
      onDrop={(e) => { const from = e.dataTransfer.getData(BS_MIME); if (from) { e.preventDefault(); onDropTab(from, item.id) } }}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose() } }}>
      {bar && (
        <div className="bs-field" role="tab" aria-selected aria-label={title}>
          <span className="sr-only">{title}</span>
          <span className="bs-ico web-fav">{url ? <Favicon url={url} size={16} /> : <Icon name="search" size={16} />}</span>
          <Button variant="ghost" size="sm" className="bs-addr truncate" aria-label={bar.url ? `Address: ${bar.url}` : 'Address'} title={bar.url || undefined} onClick={bar.act.openAddr}>
            {bar.url ? <><strong>{host}</strong><span className="bs-path">{rest}</span></> : <span className="bs-path">Search or type an address</span>}
          </Button>
          <Button variant="ghost" size="sm" icon={bar.loading ? 'x' : 'routines'} aria-label={bar.loading ? 'Stop' : 'Reload'} tip={bar.loading ? 'Stop' : 'Reload'} onClick={bar.loading ? bar.act.stop : bar.act.reload} />
        </div>
      )}
      {!bar && <button type="button" role="tab" className="bs-body" aria-selected={on} aria-label={title} title={title} onClick={(e) => { if (e.metaKey || e.ctrlKey) openItem(item, { beside: true }); else stageDispatch({ t: 'focus', id: item.id }) }}>
        <span className="bs-ico">{bot ? <Avatar agent={bot} size={16} /> : item.kind === 'pane' ? <Icon name={PANE_ICON[item.ref] ?? 'panel'} size={16} /> : item.kind === 'file' || item.kind === 'canvas' || item.kind === 'viewer' || item.kind === 'code' || item.kind === 'computer' || item.kind === 'newtab' ? <Icon name={tabIcon(item)} size={16} /> : item.kind === 'subagent' ? <Icon name={PANE_ICON.Subagents!} size={16} /> : url ? <Favicon url={url} size={16} /> : <Icon name="globe" size={16} />}{needs ? <span className="bs-dot needs" role="img" aria-label={`${bot!.name} needs you`} /> : driving ? <span className="bs-dot driving" role="img" aria-label={`${bot!.name} is driving`} /> : yours ? <span className="bs-dot yours" role="img" aria-label="You have control" /> : done[item.id] ? <span className="bs-dot done" role="img" aria-label="Done"><Icon name="check" size={8} /></span> : null}</span>
        <span className="bs-title truncate">{title}</span>
        {(driving || needs) && <span className="bs-lock" role="img" aria-label={`Locked while ${bot!.name} drives`}><Icon name="lock" size={10} /></span>}
      </button>}
      <button type="button" className="bs-x" aria-label={`Close tab ${title}`} tabIndex={on ? 0 : -1} onClick={onClose}><Icon name="x" size={10} /></button>
      {unread[item.id] && <span className="bs-ud" role="img" aria-label="Unread" />}
      {(driving || needs) && <span className={`bs-under${needs ? ' needs' : ''}`} aria-hidden="true" />}
    </div>
  )
}

/** The Browser segment's tab strip: web pages only. New tab (Open or ⌘T), × or middle-click or ⌘W to close, drag to reorder, and it scrolls once tabs reach 64px. */
export function BrowserStrip({ bots }: { bots: ReadonlySet<string> }) {
  const { tabs, active } = useStripTabs(bots)
  const close = useCloseItem()
  const list = useRef<HTMLDivElement>(null)
  const { agents } = useApp()
  const [menu, setMenu] = useState<{ id: string; el: HTMLElement } | null>(null)
  useEffect(() => { const id = requestAnimationFrame(() => list.current?.querySelector('.bs-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })); return () => cancelAnimationFrame(id) }, [active, tabs.length]) // after layout: the address field and the strip's width settle a frame late
  const [more, setMore] = useState(false) // tabs overflow: a chevron lists them all (this is the old "N open" switcher, folded into the strip)
  useEffect(() => {
    const el = list.current
    if (!el) return
    const check = () => setMore(el.scrollWidth > el.clientWidth + 1)
    check()
    const ro = new ResizeObserver(check); ro.observe(el)
    return () => ro.disconnect()
  }, [tabs.length])
  const ids = tabs.map((t) => t.id)
  return (
    <div className="bs" data-testid="browser-strip">
      {tabs.length > 0 && <div className="bs-list" role="tablist" aria-label="Browser tabs" ref={list} onWheel={(e) => { if (e.deltaX === 0 && list.current) list.current.scrollLeft += e.deltaY }} onDragOver={(e) => { if (e.dataTransfer.types.includes(BS_MIME)) e.preventDefault() }} onDrop={(e) => { const from = e.dataTransfer.getData(BS_MIME); if (from && e.target === e.currentTarget) setOrder(moveTab(ids, from, null)) }}>
        {tabs.map((t, i) => <Fragment key={t.id}>{isBotPage(t) && i > 0 && !isBotPage(tabs[i - 1]!) && <span className="bs-sep" role="separator" aria-orientation="vertical" />}<Tab item={t} on={t.id === active} onClose={() => close(t.id)} onMenu={(el) => setMenu({ id: t.id, el })} onDropTab={(from, before) => setOrder(moveTab(ids, from, before))} /></Fragment>)}
      </div>}
      {menu && <TabMenu tab={tabs.find((t) => t.id === menu.id)} anchor={menu.el} bots={agents.filter((a) => a.kind === 'bot' && !a.archived && !a.hidden)} onClose={() => setMenu(null)} onCloseTab={() => close(menu.id)} />}
      {more && <MenuTrigger label="All tabs" items={tabs.map((t): MenuEntry => ({ label: tabTitle(t), icon: tabIcon(t), checked: t.id === active, onSelect: () => stageDispatch({ t: 'focus', id: t.id }) }))}>{(p) => <Button {...p} variant="ghost" size="sm" icon="chevron" className="bs-more" aria-label="All tabs" tip="All tabs" />}</MenuTrigger>}
    </div>
  )
}

/** Right-click a tab: hand your page to a Bot (the same hand-off sheet as the toolbar and the rail drag), or close it. It sits in the webview layer, above the page. */
function TabMenu({ tab, anchor, bots, onClose, onCloseTab }: { tab?: StageItem; anchor: HTMLElement; bots: Agent[]; onClose(): void; onCloseTab(): void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus()
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key, true); window.addEventListener('blur', onClose)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', onClose) }
  }, [onClose])
  if (!tab) return null
  const hand = (botId: string) => { onClose(); stageDispatch({ t: 'focus', id: tab.id }); setTimeout(() => emit('hand-page', { botId, itemId: tab.id }), 150) } // the page's own view takes it from there once it is in front
  return (
    <LayerPortal anchor={anchor} align="left">
      <div ref={ref} className="bs-menu" role="menu" aria-label="Tab menu">
        {tab.kind === 'web' && <>
          <div className="bs-menu-head">Hand to</div>
          {bots.map((b) => <button key={b.id} type="button" role="menuitem" className="bs-menu-item" onClick={() => hand(b.id)}><Avatar agent={b} size={20} /><span className="truncate">{b.name}</span></button>)}
          <div className="bs-menu-sep" role="separator" />
        </>}
        <button type="button" role="menuitem" className="bs-menu-item" onClick={() => { onClose(); onCloseTab() }}>Close tab</button>
      </div>
    </LayerPortal>
  )
}
