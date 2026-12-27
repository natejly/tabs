import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../context'
import { useBotPagesCount, pageItemId } from '../lib/pageCard'
import { useBotWeb } from '../lib/botWeb'
import { layoutOf, openItem, openPanel, setLayout, stageDispatch, useStage, type Layout } from '../lib/stage'
import { api } from '../api'
import { emit } from '../lib/bus'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { Button, ContextMenu, type MenuItem } from '../ui'
import { useWebProfiles } from '../lib/webProfiles'
import { BotPillMenu } from './BotPillMenu'
import { BrowserStrip, useStripTabs } from './BrowserStrip'
import { Icon, type IconName } from './icons'
import { useWebBar } from '../lib/webBar'
import { useStageHistory } from '../lib/stageHistory'
import { useStageScope } from './useStageScope'
import { t } from '../../../shared/i18n'
import './toprail.css'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const MOD = MAC ? '⌘' : 'Ctrl+'
const ALT = MAC ? '⌥' : 'Alt+'
const LAYOUT: Record<Layout, { icon: IconName; label: string; key: string }> = {
  split: { icon: 'panel', get label() { return t('Split') }, key: `${MOD}${ALT}2` },
  full: { icon: 'layoutFull', get label() { return t('Full') }, key: `${MOD}${ALT}3` },
  hidden: { icon: 'layoutChat', get label() { return t('Chat only') }, key: `${MOD}${ALT}1` },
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
  const cols = layout === 'hidden' ? '1fr' : full ? 'auto 1fr' : left ? `${stageW}px 1fr` : `1fr calc(${stageW}px + var(--s-2) - var(--row-end, var(--s-2)))` // the window buttons (Windows, Linux) sit over the Stage's column, so the row ends before the panel does; hidden: the pill is centred over the whole chat; the right controls overlay its end
  const showDetails = () => { const id = selectedCrew?.id ?? selected?.id; if (id) openPanel(id, 'Details') } // a normal tab: opened, or focused if it is already there; a hidden Stage comes back with it in front
  const pillClick = full ? onChat : showDetails // Full has no chat on screen: its name is the way to it; Details stays in the menu
  const pillShows = full ? 'Chat' as const : 'Details' as const
  const webItem = st.shown ? st.items.find((i) => i.id === st.current && i.kind === 'web') : undefined
  const bar = useWebBar(webItem?.id)
  const ownArrows = webItem || (st.shown && st.items.find((i) => i.id === st.current)?.kind === 'newtab') // a page and the New tab have Back and Forward in their own toolbar
  const hist = useStageHistory((id) => { const i = st.items.find((x) => x.id === id); return !!i && bots.has(i.botId) })
  const profiles = useWebProfiles()
  const [plus, setPlus] = useState<{ x: number; y: number } | null>(null)
  const simOn = useDesktopPlugins().screens.some((x) => x.pluginId === 'devicepanel') // the Simulator plugin is on: the + menu opens its device tab
  const plusItems: MenuItem[] = [ // right-click the +: a tab in a chosen profile, or a window of its own
    { label: t('New tab'), icon: 'plus', onSelect: () => emit('new-tab', { profile: 'default' }) },
    ...profiles.list.map((p): MenuItem => ({ label: `New tab in ${p.name}`, icon: 'plus', onSelect: () => emit('new-tab', { profile: p.id }) })),
    { label: t('New private tab'), icon: 'plus', onSelect: () => emit('new-tab', { profile: 'private' }) },
    ...(simOn ? [{ label: t('Device'), icon: 'computer' as IconName, onSelect: () => openItem({ kind: 'device', ref: 'sim', botId: selected?.id ?? '', title: t('Simulator') }, { beside: true }) }] : []),
    ...(window.desktop?.popOut ? ['sep' as const, { label: t('New window'), icon: 'panel' as IconName, onSelect: () => emit('new-window', { private: false }) }, { label: t('New private window'), icon: 'panel' as IconName, onSelect: () => emit('new-window', { private: true }) }] : []),
  ]
  const openBtn = <><Button variant="ghost" icon="plus" className="stage-open" aria-label={t('New tab')} tip="New tab" shortcut={`${MOD}T`} data-shortcut="thread" data-testid="new-tab-btn" onClick={() => emit('new-tab')} onContextMenu={(e: React.MouseEvent) => { e.preventDefault(); setPlus({ x: e.clientX, y: e.clientY }) }} />{plus && <ContextMenu x={plus.x} y={plus.y} onClose={() => setPlus(null)} items={plusItems} />}</> // the one new-tab control: in the strip right after the last chip, or in the rail in Chat only (no strip)
  const lay: Layout = narrow && layout !== 'hidden' ? 'full' : layout // a narrow window has no split: the Stage has the window
  const others = (['hidden', 'split', 'full'] as const).filter((l) => l !== lay && !(narrow && l === 'split')) // the layouts you are not in: a narrow window has no Split
  const pill = (
    <>
      {selectedCrew
          ? <BotPillMenu crew={selectedCrew} members={members} onShow={pillClick} shows={pillShows} />
          : selected && <BotPillMenu agent={selected} extra={full && bar?.url ? [{ label: `Ask ${selected.name} about this page`, icon: 'chat', onSelect: bar.act.ask }, { label: `Hand this tab to ${selected.name}`, icon: 'share', onSelect: bar.act.hand }] : []} onShow={pillClick} shows={pillShows} status={selected.status} sessionId={selected.currentSessionId} onFresh={() => { void api.freshSession(selected.id).catch(() => {}) }} />}
    </>
  )
  const rail = (
    <div className="top-rail" data-layout={lay} data-side={left ? 'left' : 'right'} style={{ gridTemplateColumns: cols }}>
      <div className={`tr-chat${full ? ' left' : ''}`}>
        {!full && pill}
        {selected?.kind === 'bot' && pages > 0 && !(layout === 'hidden' && tabs.length > 0) && ( // Chat only with tabs open shows no count; the layout buttons bring the Stage back
          <button type="button" className="tr-pages" data-testid="pages-chip" aria-label={`${pages} ${pages === 1 ? 'page' : 'pages'} open in ${selected.name}'s browser`} onClick={() => { const e = entries.filter((x) => x.agentId === selected.id).at(-1); if (e) stageDispatch({ t: 'focus', id: pageItemId(e) }) }}>{pages} {pages === 1 ? 'page' : 'pages'}</button>
        )}
      </div>
      <div className="tr-stage">
        {layout !== 'hidden' && (
          <div className="tr-tabs" role="presentation">
            <BrowserStrip bots={bots} end={<>{openBtn}<Button variant="ghost" icon="chevronDown" className="stage-open" aria-label={t('Search tabs')} tip="Search tabs" data-testid="tab-search-btn" onClick={() => emit('tab-search')} /></>} />
          </div>
        )}
        {layout === 'hidden' && openBtn}
        <div className="tr-right">
          {layout !== 'hidden' && !ownArrows && <><Button variant="ghost" icon="arrowLeft" className="tr-hist" aria-label={t('Back')} tip="Back" shortcut={`${MOD}[`} disabled={!hist.back} onClick={() => emit('stage-history', { dir: -1 })} /><Button variant="ghost" icon="arrowRight" className="tr-hist" aria-label={t('Forward')} tip="Forward" shortcut={`${MOD}]`} disabled={!hist.forward} onClick={() => emit('stage-history', { dir: 1 })} /></>}
          {full && <><div className="tr-bot">{pill}</div></>} {/* Full: the Bot entry is the right-end chip (before the layout buttons), on every tab kind; its click opens the chat window */}
          {others.map((l) => <Button key={`${lay}-${l}`} variant="ghost" icon={LAYOUT[l].icon} className="tr-layout" data-layout-btn={l} aria-label={LAYOUT[l].label} tip={LAYOUT[l].label} shortcut={LAYOUT[l].key} onClick={(e) => { const kb = e.currentTarget.matches(':focus-visible'); setLayout(l); if (kb) setTimeout(() => document.querySelector<HTMLElement>('.tr-right .tr-layout')?.focus(), 60) }} />)} {/* the other layouts, one click each; ⌘⇧B cycles. The buttons remount per layout, so a keyboard user's focus moves to the first one instead of falling to the page */}
        </div>
      </div>
    </div>
  )
  return slot ? createPortal(rail, slot) : rail
}
