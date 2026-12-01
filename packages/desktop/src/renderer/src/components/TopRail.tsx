import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../context'
import { useBotPagesCount, pageItemId } from '../lib/pageCard'
import { useBotWeb } from '../lib/botWeb'
import { layoutOf, openPanel, setLayout, stageDispatch, useStage, type Layout } from '../lib/stage'
import { api } from '../api'
import { emit } from '../lib/bus'
import { Button, MenuTrigger, type MenuEntry } from '../ui'
import { BotPillMenu } from './BotPillMenu'
import { BrowserStrip, useStripTabs } from './BrowserStrip'
import { Icon, type IconName } from './icons'
import { useWebBar } from '../lib/webBar'
import { useStageScope } from './useStageScope'
import './toprail.css'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const MOD = MAC ? '⌘' : 'Ctrl+'
const ALT = MAC ? '⌥' : 'Alt+'
const LAYOUT: Record<Layout, { icon: IconName; label: string; key: string }> = {
  split: { icon: 'panel', label: 'Split', key: `${MOD}${ALT}2` },
  full: { icon: 'layoutFull', label: 'Full', key: `${MOD}${ALT}3` },
  hidden: { icon: 'layoutChat', label: 'Chat only', key: `${MOD}${ALT}1` },
}

/**
 * The one 40px rail across the top of the chat and the Stage (in the title-bar row, clear of the traffic lights): the Bot pill (its name opens a Details tab, or in Full the chat; right-click and ArrowDown open the menu (no chevron): Start fresh, Bot settings, Details, Members),
 * then, over the Stage, its tabs (pages, Details and the other panels the owner opened; no pinned icons: Library, Computer and Sessions open from the New tab) and at the right end all tabs, Open and the two layouts you are not in (⌘⇧B cycles).
 * Split: the rail divides where the chat and the Stage do. Full (and a narrow window): the Stage fills the window and the pill opens the chat. Chat only: the pill, Open and the other two layouts.
 */
export function TopRail({ stageW, left, narrow, strip, onChat }: { stageW: number; /** The Stage is on the left of the chat (Panel side setting): the rail mirrors with it. */ left: boolean; narrow: boolean; strip: boolean; /** The pill's click in Full: open or fold the chat (narrow: back to Chat only). */ onChat(): void }) {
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
  const pillClick = full ? onChat : showDetails // Full has no chat on screen: its name is the way to it; Details stays in the menu
  const webItem = st.shown ? st.items.find((i) => i.id === st.current && i.kind === 'web') : undefined
  const bar = useWebBar(webItem?.id)
  const moreItems: MenuEntry[] = bar ? [
    { label: 'Back', icon: 'chevronLeft', shortcut: `${MOD}[`, onSelect: bar.act.back },
    { label: 'Forward', icon: 'chevron', shortcut: `${MOD}]`, onSelect: bar.act.forward },
    'sep',
    { label: 'Find in page', icon: 'search', shortcut: `${MOD}F`, onSelect: bar.act.find },
    { label: bar.loading ? 'Stop loading' : 'Reload', icon: 'routines', shortcut: `${MOD}R`, disabled: !bar.url, onSelect: bar.loading ? bar.act.stop : bar.act.reload },
    { label: 'Open in Chrome', icon: 'globe', disabled: !bar.url, onSelect: bar.act.openInChrome },
    { label: 'Copy link', icon: 'copy', disabled: !bar.url, onSelect: bar.act.copyLink },
    { label: 'Inspect', icon: 'code', onSelect: bar.act.inspect },
    { label: 'Import sign-ins…', icon: 'key', onSelect: bar.act.importLogins },
    ...(bar.saved.length ? ['sep' as const, ...bar.saved.map((l): MenuEntry => ({ label: `Fill ${l.label} · ${l.host}`, icon: 'key', onSelect: () => bar.act.fill(l.id) }))] : []),
    ...(bar.shared.length ? ['sep' as const, ...bar.shared.map((g): MenuEntry => ({ label: `Stop sharing: ${g.label}`, onSelect: () => bar.act.stopSharing(g.id) }))] : []),
  ] : []
  const openBtn = <Button variant="ghost" icon="plus" className="stage-open" aria-label="New tab" tip="New tab" shortcut={`${MOD}T`} data-shortcut="thread" data-testid="new-tab-btn" onClick={() => emit('new-tab')} /> // the one new-tab control: in the strip right after the last chip, or in the rail in Chat only (no strip)
  const lay: Layout = narrow && layout !== 'hidden' ? 'full' : layout // a narrow window has no split: the Stage has the window
  const others = (['hidden', 'split', 'full'] as const).filter((l) => l !== lay && !(narrow && l === 'split')) // the layouts you are not in: a narrow window has no Split
  const more = bar && ( // right after the Bot pill, wherever the pill is (the rail's left cell, or the right end in Full)
    <MenuTrigger label="More" items={moreItems} side="bottom" align="end">{(p) => <Button {...p} variant="ghost" icon="moreV" className="tr-more" aria-label="More" tip="More" />}</MenuTrigger>
  )
  const pill = (
    <>
      {selectedCrew
          ? <BotPillMenu crew={selectedCrew} members={members} onShow={pillClick} />
          : selected && <BotPillMenu agent={selected} extra={full && bar?.url ? [{ label: `Ask ${selected.name} about this page`, icon: 'chat', onSelect: bar.act.ask }, { label: `Hand this tab to ${selected.name}`, icon: 'share', onSelect: bar.act.hand }] : []} onShow={pillClick} status={selected.status} sessionId={selected.currentSessionId} onFresh={() => { void api.freshSession(selected.id).catch(() => {}) }} />}
    </>
  )
  const rail = (
    <div className="top-rail" data-layout={lay} data-side={left ? 'left' : 'right'} style={{ gridTemplateColumns: cols }}>
      <div className={`tr-chat${full ? ' left' : ''}`}>
        {!full && <>{pill}{more}</>}
        {layout === 'hidden' && tabs.length > 0 // Chat only: every open tab of this Bot (yours and its own); the chip brings the Stage back on the last one
          ? <button type="button" className="tr-pages" data-testid="pages-chip" aria-label={`${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'} open`} onClick={() => stageDispatch({ t: 'focus', id: tabs.at(-1)!.id })}>{tabs.length} {tabs.length === 1 ? 'tab' : 'tabs'}</button>
          : selected?.kind === 'bot' && pages > 0 && (
          <button type="button" className="tr-pages" data-testid="pages-chip" aria-label={`${pages} ${pages === 1 ? 'page' : 'pages'} open in ${selected.name}'s browser`} onClick={() => { const e = entries.filter((x) => x.agentId === selected.id).at(-1); if (e) stageDispatch({ t: 'focus', id: pageItemId(e) }) }}>{pages} {pages === 1 ? 'page' : 'pages'}</button>
        )}
      </div>
      <div className="tr-stage">
        {layout !== 'hidden' && (
          <div className="tr-tabs" role="presentation">
            <BrowserStrip bots={bots} end={openBtn} />
          </div>
        )}
        {layout === 'hidden' && openBtn}
        <div className="tr-right">
          {full && <><div className="tr-bot">{pill}</div>{more}</>} {/* Full: the Bot entry is the right-end chip (before the layout buttons), on every tab kind; its click opens the chat window */}
          {others.map((l) => <Button key={`${lay}-${l}`} variant="ghost" icon={LAYOUT[l].icon} className="tr-layout" data-layout-btn={l} aria-label={LAYOUT[l].label} tip={LAYOUT[l].label} shortcut={LAYOUT[l].key} onClick={(e) => { const kb = e.currentTarget.matches(':focus-visible'); setLayout(l); if (kb) setTimeout(() => document.querySelector<HTMLElement>('.tr-right .tr-layout')?.focus(), 60) }} />)} {/* the other layouts, one click each; ⌘⇧B cycles. The buttons remount per layout, so a keyboard user's focus moves to the first one instead of falling to the page */}
        </div>
      </div>
    </div>
  )
  return slot ? createPortal(rail, slot) : rail
}
