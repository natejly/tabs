import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { emit } from '../lib/bus'
import { PAGE_MIME } from '../lib/pageAttach'
import { feedStateOf, useBrowserFeed } from '../lib/browserFeed'
import { lit, moveTab, orderSnapshot, setOrder, sortByOrder, stripTabs, subscribeOrder } from '../lib/browserTabs'
import { botWebKeyOfTab, useBotWeb } from '../lib/botWeb'
import { itemId, stageDispatch, useStage, type StageItem } from '../lib/stage'
import { tabTitle } from '../lib/tabKinds'
import { isHanded, webUrlOf } from '../lib/webTab'
import { Avatar } from '../ui'
import { Favicon } from './Favicon'
import { Icon } from './icons'
import { useCloseItem } from './useCloseItem'
import './browserstrip.css'

/** The tabs to draw (your pages and this Bot's, in the owner's order) and the one lit. */
export function useStripTabs(bots: ReadonlySet<string>): { tabs: StageItem[]; active: string | null } {
  const st = useStage()
  const ord = useSyncExternalStore(subscribeOrder, orderSnapshot)
  return useMemo(() => {
    const tabs = sortByOrder(stripTabs(st.items, bots, isHanded), ord)
    return { tabs, active: lit(st.current, st.items, tabs, (b) => { const k = botWebKeyOfTab(b, feedStateOf(b)?.tabId); return k ? itemId('botweb', k) : undefined }) }
  }, [st.items, st.current, bots, ord])
}

const BS_MIME = 'application/x-boathouse-tab'

/** One tab. A Bot's page shows the Bot's face; while the Bot drives it the tab gets a Bot-colored underline and a lock (only that tab: yours stay fully usable). */
function Tab({ item, on, onDropTab, onClose }: { item: StageItem; on: boolean; onDropTab(from: string, before: string): void; onClose(): void }) {
  const { agents } = useApp()
  const bot = item.kind === 'web' ? undefined : agents.find((a) => a.id === item.botId)
  const { state } = useBrowserFeed(item.botId, !!bot)
  const { entries, held } = useBotWeb()
  const entry = item.kind === 'botweb' ? entries.find((e) => e.key === item.ref) : undefined
  const acted = item.kind === 'browser' || (!!state?.tabId && entry?.wc !== undefined && state.tabId === `t${entry.wc}`)
  const working = bot?.status === 'working' || bot?.status === 'thinking'
  const driving = !!bot && working && acted && !(entry ? held[entry.key] : state?.held)
  const url = item.kind === 'web' ? webUrlOf(item.ref) || undefined : undefined
  const title = tabTitle(item)
  return (
    <div className={`bs-tab bot-scope${on ? ' on' : ''}`} style={botStyleOf(bot)} data-tab-id={item.id} data-kind={item.kind} data-driving={driving || undefined}
      draggable onDragStart={(e) => { e.dataTransfer.setData(BS_MIME, item.id); e.dataTransfer.setData(PAGE_MIME, item.id); e.dataTransfer.effectAllowed = 'copyMove' }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(BS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
      onDrop={(e) => { const from = e.dataTransfer.getData(BS_MIME); if (from) { e.preventDefault(); onDropTab(from, item.id) } }}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose() } }}>
      <button type="button" role="tab" className="bs-body" aria-selected={on} aria-label={title} title={title} onClick={() => stageDispatch({ t: 'focus', id: item.id })}>
        <span className="bs-ico">{bot ? <Avatar agent={bot} size={16} /> : url ? <Favicon url={url} size={16} /> : <Icon name="globe" size={16} />}</span>
        <span className="bs-title truncate">{title}</span>
        {driving && <span className="bs-lock" role="img" aria-label={`Locked while ${bot!.name} drives`}><Icon name="lock" size={10} /></span>}
      </button>
      <button type="button" className="bs-x" aria-label={`Close tab ${title}`} tabIndex={on ? 0 : -1} onClick={onClose}><Icon name="x" size={10} /></button>
      {driving && <span className="bs-under" aria-hidden="true" />}
    </div>
  )
}

/** The Browser segment's tab strip: web pages only. New tab (+ or ⌘T), × or middle-click or ⌘W to close, drag to reorder, and it scrolls once tabs reach 64px. */
export function BrowserStrip({ bots }: { bots: ReadonlySet<string> }) {
  const { tabs, active } = useStripTabs(bots)
  const close = useCloseItem()
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.querySelector('.bs-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [active])
  if (!tabs.length) return null
  const ids = tabs.map((t) => t.id)
  return (
    <div className="bs" data-testid="browser-strip">
      <div className="bs-list" role="tablist" aria-label="Browser tabs" ref={list} onDragOver={(e) => { if (e.dataTransfer.types.includes(BS_MIME)) e.preventDefault() }} onDrop={(e) => { const from = e.dataTransfer.getData(BS_MIME); if (from && e.target === e.currentTarget) setOrder(moveTab(ids, from, null)) }}>
        {tabs.map((t) => <Tab key={t.id} item={t} on={t.id === active} onClose={() => close(t.id)} onDropTab={(from, before) => setOrder(moveTab(ids, from, before))} />)}
      </div>
      <button type="button" className="bs-new" aria-label="New tab" title="New tab" onClick={() => emit('open-box')}><Icon name="plus" size={14} /></button>
    </div>
  )
}
