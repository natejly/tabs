import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { useBotPagesCount, pageItemId } from '../lib/pageCard'
import { useBotWeb } from '../lib/botWeb'
import { cycleLayout, itemId, layoutOf, openPanel, stageDispatch, useStage, type Layout, type PanelName } from '../lib/stage'
import { useCodingSessions } from '../lib/codingSessions'
import { boxExists } from '../lib/stagePanes'
import { useBoxState } from './useBoxState'
import { api } from '../api'
import { emit } from '../lib/bus'
import { Avatar, Tip } from '../ui'
import { BotPillMenu } from './BotPillMenu'
import { BrowserStrip } from './BrowserStrip'
import { Icon, type IconName } from './icons'
import { StageSwitcher } from './StageSwitcher'
import { useStageScope } from './useStageScope'
import './toprail.css'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const MOD = MAC ? '⌘' : 'Ctrl+'
const SHIFT = MAC ? '⇧' : 'Shift+'
const LAYOUT: Record<Layout, { icon: IconName; label: string }> = { split: { icon: 'panel', label: 'Split' }, full: { icon: 'expand', label: 'Full' }, hidden: { icon: 'chat', label: 'Chat only' } }

/**
 * The one 40px rail across the top of the chat and the Stage (in the title-bar row, clear of the traffic lights): the Bot pill (its menu: Start fresh, Bot settings, Members),
 * then, over the Stage, its tabs (Details pinned, then pages and the panels the owner opened) and at the right end all tabs, Open and the layout control.
 * Split: the rail divides where the chat and the Stage do. Full (and a narrow window): the Stage fills the window and Chat is the first tab. Hidden: the pill, Open and the layout control.
 */
export function TopRail({ stageW, left, narrow, strip, drawer, onChatTab }: { stageW: number; /** The Stage is on the left of the chat (Panel side setting): the rail mirrors with it. */ left: boolean; narrow: boolean; strip: boolean; drawer: boolean; onChatTab(): void }) {
  const { agents, crews, selected, selectedCrew } = useApp()
  const st = useStage()
  const { owner, bots } = useStageScope()
  const layout = layoutOf(st)
  const pages = useBotPagesCount(selected?.kind === 'bot' ? selected.id : '') // pages the Bot has open
  const { entries } = useBotWeb()
  const full = layout !== 'hidden' && (narrow || strip) // the Stage has the window; the chat is one of its tabs
  const members = selectedCrew ? selectedCrew.memberIds.flatMap((id) => agents.find((a) => a.id === id) ?? []) : []
  void crews
  const cols = layout === 'hidden' ? '1fr' : full ? 'auto 1fr' : left ? `${stageW}px 1fr` : `1fr ${stageW}px` // hidden: the pill is centred over the whole chat; the right controls overlay its end
  // The pinned panels: icon tabs that are always there and never close. Computer shows when the Bot has a box or any coding or terminal session.
  const bot = selected?.kind === 'bot' ? selected : undefined
  const hasComputer = !!bot && (!bot.plugins || bot.plugins.includes('computer'))
  const box = useBoxState(hasComputer ? owner : null, layout !== 'hidden')
  const sessions = useCodingSessions(bot ? owner : null, layout !== 'hidden')
  const pins: { name: PanelName; icon: IconName }[] = [
    { name: 'Details', icon: 'info' },
    ...((hasComputer && boxExists(box.state)) || sessions.length > 0 ? [{ name: 'Computer' as const, icon: 'computer' as const }] : []),
    { name: 'Library', icon: 'library' },
  ]
  const lay: Layout = narrow && layout !== 'hidden' ? 'full' : layout // a narrow window has no split: the Stage has it
  return (
    <div className="top-rail" data-layout={lay} data-side={left ? 'left' : 'right'} style={{ gridTemplateColumns: cols }}>
      <div className={`tr-chat${full ? ' left' : ''}`}>
        {selectedCrew
          ? <BotPillMenu crew={selectedCrew} members={members} />
          : selected && <BotPillMenu agent={selected} status={selected.status} sessionId={selected.currentSessionId} onFresh={() => { void api.freshSession(selected.id).catch(() => {}) }} />}
        {selected?.kind === 'bot' && pages > 0 && (
          <button type="button" className="tr-pages" data-testid="pages-chip" aria-label={`${pages} ${pages === 1 ? 'page' : 'pages'} open in ${selected.name}'s browser`} onClick={() => { const e = entries.filter((x) => x.agentId === selected.id).at(-1); if (e) stageDispatch({ t: 'focus', id: pageItemId(e) }) }}>{pages} {pages === 1 ? 'page' : 'pages'}</button>
        )}
      </div>
      <div className="tr-stage">
        {layout !== 'hidden' && (
          <div className="tr-tabs" role="presentation">
            {full && (
              <button type="button" role="tab" className={`tr-tab tr-chat-tab bot-scope${drawer ? ' on' : ''}`} style={botStyleOf(selected ?? undefined)} aria-selected={drawer} aria-label={`Chat${selected ? ` with ${selected.name}` : ''}`} title={`Chat · ${MOD}${MAC ? '⌥' : 'Alt+'}B`} onClick={onChatTab}>
                {selected ? <Avatar agent={selected} size={16} /> : <Icon name="chat" size={16} />}<span className="tr-tab-t">Chat</span>
              </button>
            )}
            {owner && pins.map((p) => {
              const on = st.current === itemId('pane', p.name, owner)
              return <Tip key={p.name} label={p.name} side="bottom"><button type="button" role="tab" className={`tr-tab tr-pin${on ? ' on' : ''}`} aria-selected={on} aria-label={p.name} data-pin={p.name.toLowerCase()} onClick={(e) => openPanel(owner, p.name, { beside: e.metaKey || e.ctrlKey })}><Icon name={p.icon} size={16} /></button></Tip>
            })}
            {owner && <span className="tr-div" role="separator" aria-orientation="vertical" />}
            <BrowserStrip bots={bots} />
          </div>
        )}
        <div className="tr-right">
          {st.items.length > 0 && <StageSwitcher />}
          <button type="button" className="btn primary stage-open" aria-label="Open" data-shortcut="thread" onClick={() => emit('open-box')}><Icon name="plus" size={14} /><span>Open</span></button>
          {layout !== 'hidden' && !narrow && (
            <Tip label={`${strip ? 'Exit full screen' : 'Full screen'} · ${MOD}${SHIFT}B`} side="bottom"><button type="button" className={`btn ghost icon tr-full${strip ? ' on' : ''}`} data-testid="fullscreen" aria-label={strip ? 'Exit full screen' : 'Full screen'} aria-pressed={strip} onClick={() => stageDispatch({ t: 'full' })}><Icon name={strip ? 'collapse' : 'expand'} size={16} /></button></Tip>
          )}
          <Tip label={`Layout: ${LAYOUT[lay].label} · ${MOD}${SHIFT}B`} side="bottom"><button type="button" className="btn ghost icon tr-layout" data-shortcut="details" data-layout-btn={lay} aria-label={`Layout: ${LAYOUT[lay].label}`} onClick={() => cycleLayout(narrow)}><Icon name={LAYOUT[lay].icon} size={16} /></button></Tip>
        </div>
      </div>
    </div>
  )
}
