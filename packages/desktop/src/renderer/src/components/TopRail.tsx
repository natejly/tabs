import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../context'
import { useBotPagesCount, pageItemId } from '../lib/pageCard'
import { useBotWeb } from '../lib/botWeb'
import { layoutOf, openPanel, setLayout, stageDispatch, toggleStage, useStage, type Layout } from '../lib/stage'
import { api } from '../api'
import { emit } from '../lib/bus'
import { Button, MenuTrigger, Tip, type MenuEntry } from '../ui'
import { BotPillMenu } from './BotPillMenu'
import { BrowserStrip, useStripTabs } from './BrowserStrip'
import { Icon, type IconName } from './icons'
import { useWebBar } from '../lib/webBar'
import { useStageScope } from './useStageScope'
import './toprail.css'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const MOD = MAC ? '⌘' : 'Ctrl+'
const SHIFT = MAC ? '⇧' : 'Shift+'
const LAYOUT: Record<Layout, { icon: IconName; label: string }> = { split: { icon: 'panel', label: 'Split' }, full: { icon: 'layoutFull', label: 'Full' }, hidden: { icon: 'layoutChat', label: 'Chat only' } }

/**
 * The one 40px rail across the top of the chat and the Stage (in the title-bar row, clear of the traffic lights): the Bot pill (its name opens a Details tab; its chevron, right-click and ArrowDown open the menu: Start fresh, Bot settings, Members),
 * then, over the Stage, its tabs (the Chat tab in Full, then pages, Details and the other panels the owner opened; no pinned icons: Library, Computer and Sessions open from the New tab) and at the right end all tabs, Open and the layout control.
 * Split: the rail divides where the chat and the Stage do. Full (and a narrow window): the Stage fills the window and Chat is the first tab (the pill opens Details, not the chat). Hidden: the pill, Open and the layout control.
 */
export function TopRail({ stageW, left, narrow, strip, drawer, onChatTab }: { stageW: number; /** The Stage is on the left of the chat (Panel side setting): the rail mirrors with it. */ left: boolean; narrow: boolean; strip: boolean; drawer: boolean; onChatTab(): void }) {
  const { agents, crews, selected, selectedCrew } = useApp()
  // The rail renders into the window row (App.tsx) so it shares one row with the traffic lights and the sidebar toggle; no slot (a lone Stage) renders in place.
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => { setSlot(document.getElementById('top-rail-slot')) }, [])
  const st = useStage()
  const { bots } = useStageScope()
  const { tabs } = useStripTabs(bots)
  const layout = layoutOf(st)
  const pages = useBotPagesCount(selected?.kind === 'bot' ? selected.id : '') // pages the Bot has open
  const { entries } = useBotWeb()
  const full = layout !== 'hidden' && (narrow || strip) // the Stage has the window; the chat is one of its tabs
  const members = selectedCrew ? selectedCrew.memberIds.flatMap((id) => agents.find((a) => a.id === id) ?? []) : []
  void crews
  const cols = layout === 'hidden' ? '1fr' : full ? 'auto 1fr' : left ? `${stageW}px 1fr` : `1fr ${stageW}px` // hidden: the pill is centred over the whole chat; the right controls overlay its end
  const showDetails = () => { const id = selectedCrew?.id ?? selected?.id; if (id) openPanel(id, 'Details') } // a normal tab: opened, or focused if it is already there; a hidden Stage comes back with it in front
  const webItem = st.shown ? st.items.find((i) => i.id === st.current && i.kind === 'web') : undefined
  const bar = useWebBar(webItem?.id)
  const moreItems: MenuEntry[] = bar ? [
    { label: 'Find in page', icon: 'search', shortcut: `${MOD}F`, onSelect: bar.act.find },
    { label: bar.loading ? 'Stop loading' : 'Reload', icon: 'routines', shortcut: `${MOD}R`, disabled: !bar.url, onSelect: bar.loading ? bar.act.stop : bar.act.reload },
    { label: 'Open in Chrome', icon: 'globe', disabled: !bar.url, onSelect: bar.act.openInChrome },
    { label: 'Copy link', icon: 'copy', disabled: !bar.url, onSelect: bar.act.copyLink },
    { label: 'Inspect', icon: 'code', onSelect: bar.act.inspect },
    { label: 'Import sign-ins…', icon: 'key', onSelect: bar.act.importLogins },
    ...(bar.saved.length ? ['sep' as const, ...bar.saved.map((l): MenuEntry => ({ label: `Fill ${l.label} · ${l.host}`, icon: 'key', onSelect: () => bar.act.fill(l.id) }))] : []),
    ...(bar.shared.length ? ['sep' as const, ...bar.shared.map((g): MenuEntry => ({ label: `Stop sharing: ${g.label}`, onSelect: () => bar.act.stopSharing(g.id) }))] : []),
  ] : []
  const openBtn = <Button variant="ghost" icon="plus" className="stage-open" aria-label="New tab" tip="New tab" shortcut={`${MOD}T`} data-shortcut="thread" onClick={() => emit('new-tab')} /> // the one new-tab control: in the strip right after the last chip, or here in the chat-only layout (no strip)
  const lay: Layout = narrow && layout !== 'hidden' ? 'full' : layout // a narrow window has no split: the Stage has it
  const layoutItems: MenuEntry[] = [
    ...(narrow ? [] : [{ label: 'Split', icon: 'panel' as const, checked: lay === 'split', onSelect: () => setLayout('split') }]),
    { label: 'Full', icon: 'layoutFull', checked: lay === 'full', onSelect: () => setLayout('full') },
    { label: 'Hide panel', icon: 'layoutChat', shortcut: `${MOD}I`, checked: lay === 'hidden', onSelect: () => { if (layout !== 'hidden') toggleStage() } },
    'sep', { label: `${MOD}${SHIFT}B cycles layouts`, disabled: true, onSelect: () => {} }, // one hint, not the chord on two rows
  ]
  const rail = (
    <div className="top-rail" data-layout={lay} data-side={left ? 'left' : 'right'} style={{ gridTemplateColumns: cols }}>
      <div className={`tr-chat${full ? ' left' : ''}`}>
        {selectedCrew
          ? <BotPillMenu crew={selectedCrew} members={members} onShow={showDetails} />
          : selected && <BotPillMenu agent={selected} onShow={showDetails} status={selected.status} sessionId={selected.currentSessionId} onFresh={() => { void api.freshSession(selected.id).catch(() => {}) }} />}
        {layout === 'hidden' && tabs.length > 0 // Chat only: every open tab of this Bot (yours and its own); the chip brings the Stage back on the last one
          ? <button type="button" className="tr-pages" data-testid="pages-chip" aria-label={`${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'} open`} onClick={() => stageDispatch({ t: 'focus', id: tabs.at(-1)!.id })}>{tabs.length} {tabs.length === 1 ? 'tab' : 'tabs'}</button>
          : selected?.kind === 'bot' && pages > 0 && (
          <button type="button" className="tr-pages" data-testid="pages-chip" aria-label={`${pages} ${pages === 1 ? 'page' : 'pages'} open in ${selected.name}'s browser`} onClick={() => { const e = entries.filter((x) => x.agentId === selected.id).at(-1); if (e) stageDispatch({ t: 'focus', id: pageItemId(e) }) }}>{pages} {pages === 1 ? 'page' : 'pages'}</button>
        )}
      </div>
      <div className="tr-stage">
        {layout !== 'hidden' && (
          <div className="tr-tabs" role="presentation">
            {(narrow || strip) && <Tip label={`Chat · ${MOD}${MAC ? '⌥' : 'Alt+'}B`} side="bottom"><Button variant="ghost" icon="chat" role="tab" className={`tr-tab tr-pin tr-chat-tab${drawer ? ' on' : ''}`} aria-selected={drawer} aria-label="Chat" data-testid="chat-tab" onClick={onChatTab} /></Tip>} {/* the way back to the chat: the pill opens Details */}
            <BrowserStrip bots={bots} end={openBtn} />
          </div>
        )}
        {/* One new-tab control, right after the last tab (the strip shrinks and scrolls, this never leaves). */}
        {layout === 'hidden' && openBtn}
        <div className="tr-right">
          {bar && (
            <MenuTrigger label="More" items={moreItems} side="bottom" align="end">{(p) => <Button {...p} variant="ghost" icon="moreH" className="tr-more" aria-label="More" tip="More" />}</MenuTrigger>
          )}
          <MenuTrigger label="Layout" items={layoutItems} side="bottom" align="end">{(p) => <Button {...p} variant="ghost" icon={LAYOUT[lay].icon} className="tr-layout" data-shortcut="details" data-layout-btn={lay} aria-label={`Layout: ${LAYOUT[lay].label}`} tip={`Layout: ${LAYOUT[lay].label}`} />}</MenuTrigger> {/* the one layout control: split, full or hide, replacing the old ⤢ and cycle buttons (full screen was only the full layout) */}
          {layout !== 'hidden' && <Button variant="ghost" icon="x" className="tr-close" aria-label="Close panel" tip="Close panel" shortcut={`${MOD}I`} onClick={toggleStage} />} {/* the top-right ×: same as ⌘I */}
        </div>
      </div>
    </div>
  )
  return slot ? createPortal(rail, slot) : rail
}
