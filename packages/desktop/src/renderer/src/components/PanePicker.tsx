import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { drivenBy, isDriven, useDriven } from '../lib/drivenTabs'
import { isBotPage } from '../lib/browserTabs'
import { emit } from '../lib/bus'
import { kindLabel, moveActive, pickerSections, startIndex } from '../lib/panePicker'
import { itemId, stageDispatch, stageGet, type StageItem } from '../lib/stage'
import { tabTitle, useTabMeta } from '../lib/tabKinds'
import { webUrlOf } from '../lib/webTab'
import { tabSite } from '../../../shared/siteName'
import { Button } from '../ui'
import { TabGlyph, useStripTabs } from './BrowserStrip'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'
import './panepicker.css'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

/**
 * The empty pane of a split: pick which tab fills it. Your tabs first, then the Bot's own (the strip's order), a New tab card, a search, arrows and Enter.
 * No page snapshots exist to show (a Bot's page is a live view, yours are webviews), so a card is a big icon tile: opening nothing extra from here.
 * Focus stays in the search box (options are aria-activedescendant), so Esc and typing always reach it.
 */
export function PanePicker({ index, focused, active, bots, shown }: { index: number; focused: boolean; /** The Stage is on screen (not parked behind Settings or hidden). */ active: boolean; bots: ReadonlySet<string>; shown: ReadonlySet<string> }) {
  const { agents } = useApp()
  const { tabs } = useStripTabs(bots)
  useDriven(); useTabMeta()
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null)
  const sections = useMemo(() => pickerSections({
    tabs, shown, query: q, title: tabTitle, url: (i) => (i.kind === 'web' ? webUrlOf(i.ref) || undefined : undefined),
    theirs: (i) => isBotPage(i) || isDriven(i.id), who: (i) => drivenBy(i.id) ?? i.botId,
  }), [tabs, shown, q]) // eslint-disable-line react-hooks/exhaustive-deps -- driven marks ride the useDriven() render
  const options: (StageItem | null)[] = [null, ...sections.flatMap((s) => s.items)] // null: the New tab card, always first
  const sel = Math.min(at, options.length - 1)
  useEffect(() => { setAt(startIndex(q, options.length)) }, [q, options.length]) // the highlight restarts per search (and when the matches change under it)
  useEffect(() => { if (focused && active) input.current?.focus({ preventScroll: true }) }, [focused, active])
  useLayoutEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [sel])

  const fill = (id: string) => stageDispatch({ t: 'fillPane', index, id })
  const newTab = () => {
    const owner = [...bots][0] ?? ''
    const have = stageGet().items.find((i) => i.kind === 'newtab' && bots.has(i.botId))
    if (have) { if (shown.has(have.id)) stageDispatch({ t: 'focus', id: have.id }); else fill(have.id); emit('newtab-focus', have.id); return }
    const ref = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    stageDispatch({ t: 'open', item: { kind: 'newtab', ref, botId: owner, title: t('New tab') }, focus: false }) // created without taking focus, then placed in THIS pane
    fill(itemId('newtab', ref))
    setTimeout(() => emit('newtab-focus', itemId('newtab', ref)), 60)
  }
  const choose = (i: number) => { const o = options[i]; if (o === undefined) return; if (o) fill(o.id); else newTab() }
  const cancel = () => stageDispatch({ t: 'cancelPane', index })
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); choose(sel); return }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); return }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { // the caret keeps the arrows while text is being edited
      const el = input.current
      if (q && el && e.target === el && !(e.key === 'ArrowLeft' ? el.selectionStart === 0 && el.selectionEnd === 0 : el.selectionStart === q.length)) return
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const boxes = [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].map((el) => el.getBoundingClientRect())
      const to = moveActive(sel, e.key, boxes)
      e.preventDefault(); if (to !== null) setAt(to)
    }
  }
  const pt = useRef({ x: -1, y: -1 })
  const hover = (k: number) => (e: React.MouseEvent) => { const moved = Math.abs(e.clientX - pt.current.x) + Math.abs(e.clientY - pt.current.y) > 1; pt.current = { x: e.clientX, y: e.clientY }; if (moved && sel !== k) setAt(k) } // a card sliding under a resting pointer (filtering, a reflow) fires a move at the same spot: it must not steal the highlight
  const id = (n: number) => `pp-${index}-${n}`
  let n = 0
  const card = (item: StageItem) => {
    const k = n++ + 1 // options[0] is New tab
    const botId = isBotPage(item) ? item.botId : drivenBy(item.id)
    const bot = botId ? agents.find((a) => a.id === botId) : undefined
    const url = item.kind === 'web' ? webUrlOf(item.ref) || undefined : undefined
    const site = url ? tabSite(url) : ''
    return (
      <div key={item.id} id={id(k)} role="option" aria-selected={sel === k} className="pp-card" data-testid="pane-pick" data-tab={item.id} data-kind={item.kind} onClick={() => choose(k)} onMouseMove={hover(k)}>
        <span className="pp-tile" aria-hidden="true"><TabGlyph item={item} bot={bot} size={28} /></span>
        <span className="pp-title truncate">{tabTitle(item)}</span>
        <span className="pp-kind truncate">{kindLabel(item)}{site && ` · ${site}`}</span>
      </div>
    )
  }
  const none = sections.length === 0
  return (
    <div className="pane-picker" role="group" aria-label={t('Choose a tab for this pane')} data-testid="pane-picker" data-focused={focused || undefined} onKeyDown={onKey}>
      <div className="pp-head">
        <div className="pp-search">
          <Icon name="search" size={14} />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search your tabs')} aria-label={t('Search tabs')} role="combobox" aria-expanded="true" aria-controls={`pp-list-${index}`} aria-activedescendant={sel === 0 ? id(0) : options[sel] ? id(sel) : undefined} spellCheck={false} autoComplete="off" />
        </div>
        <Button variant="ghost" size="sm" icon="x" aria-label={t('Cancel split')} tip="Cancel split" shortcut="Esc" onClick={cancel} />
      </div>
      <div className="pp-body" ref={list} id={`pp-list-${index}`} role="listbox" aria-label={t('Tabs to open in this pane')}>
        <div id={id(0)} role="option" aria-selected={sel === 0} className="pp-new" data-testid="pane-pick-new" onClick={() => choose(0)} onMouseMove={hover(0)}>
          <span className="pp-tile sm" aria-hidden="true"><Icon name="plus" size={16} /></span>
          <span className="pp-new-text"><span className="pp-title">{t('New tab')}</span><span className="pp-kind">{t('Search, open a file or a Bot\'s screen')}</span></span>
          <span className="pp-new-key" aria-hidden="true">{MAC ? '⌘T' : t('Ctrl+T')}</span>
        </div>
        {sections.map((s) => {
          const bot = s.botId ? agents.find((a) => a.id === s.botId) : undefined
          const label = s.botId ? `${bot?.name ?? 'Bot'}'s tabs` : 'Your tabs'
          return (
            <div key={s.key} className="pp-section bot-scope" role="group" aria-label={label} style={botStyleOf(bot)}>
              <div className="pp-label">{label}</div>
              <div className="pp-grid">{s.items.map(card)}</div>
            </div>
          )
        })}
        {none && <p className="pp-empty" role="status">{q.trim() ? `No tabs match "${q.trim()}".` : t('No other tabs are open. Make a new one for this pane.')}</p>}
      </div>
    </div>
  )
}
