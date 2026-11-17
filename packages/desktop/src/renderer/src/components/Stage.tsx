import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { Tip } from '../ui'
import { botStyleOf } from '../lib/botColor'
import { emit, on } from '../lib/bus'
import { withMotion } from '../lib/motion'
import { clampRatio, setSegment, shownIds, stageDispatch, toggleStage, useSegment, useStage, SEGMENTS, type Segment, type StageItem } from '../lib/stage'
import { heldIds, KEEP_KINDS, keptTabs, touchMru } from '../lib/tabKeep'
import { useBotWeb } from '../lib/botWeb'
import { tabKindOf, tabTitle, type TabViewProps } from '../lib/tabKinds'
import { restoreScroll, saveScroll } from '../lib/scrollKeep'
import { ErrorBoundary } from '../lib/reportError'
import { Chat } from './Chat'
import { BotWebHost } from './BotWebHost'
import { Icon, type IconName } from './icons'
import { StagePanel } from './StagePanels'
import { StageSwitcher } from './StageSwitcher'
import { BrowserFirstRunCard } from '../plugins/chromeimport/BrowserFirstRunCard'
import { TileClose } from './TileClose'
import { useCloseItem } from './useCloseItem'
import { useBoxState } from './useBoxState'
import { boxExists } from '../lib/stagePanes'
import './tabKinds'
import './stage.css'

const CrewView = lazy(() => import('./CrewView').then((m) => ({ default: m.CrewView })))
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
/** Below this width (a 900px window) the chat and the Stage take turns. */
export const NARROW = 840
const SEG_ICON: Record<Segment, IconName> = { Browser: 'globe', Computer: 'computer', Details: 'info', Library: 'library', Context: 'brain' }
/** Each side keeps this much when the divider is dragged. */
const SIDE_MIN = 360

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

/** The chat with the Stage beside it. The chat is always home; the Stage shows one item (two when opened beside) and is hidden when nothing is open. State: lib/stage.ts. */
export function ChatStage() {
  const { agents, crews, selected, selectedCrew, devMode } = useApp()
  const st = useStage()
  const [root, w] = useSize<HTMLDivElement>()
  const close = useCloseItem()
  const narrow = w > 0 && w < NARROW
  const N = useRef(narrow); N.current = narrow
  const owner = selected?.id ?? selectedCrew?.id ?? null
  // Segments: Computer only when the Bot has a computer (a Bot, not a crew, with the plugin on), Context in Dev mode, Details always.
  const stored = useSegment(owner)
  const hasComputerPlugin = selected?.kind === 'bot' && (!selected.plugins || selected.plugins.includes('computer'))
  const box = useBoxState(hasComputerPlugin ? owner : null, st.shown)
  const avail = SEGMENTS.filter((g) => g === 'Browser' || g === 'Details' || g === 'Library' || (g === 'Computer' && hasComputerPlugin && ((boxExists(box.state) && !box.loading) || (box.loading && stored === 'Computer'))) || (g === 'Context' && devMode && !!selected))
  const seg: Segment = avail.includes(stored) ? stored : 'Browser'
  const on_ = st.shown
  // A stored segment that is not offered (a crew asked for Computer, the box is gone) falls back for good, not just on screen.
  useEffect(() => { if (owner && stored !== seg && !(hasComputerPlugin && box.loading)) setSegment(owner, seg) }, [owner, stored, seg, hasComputerPlugin, box.loading])
  const G = useRef<Segment>('Browser')
  // Showing an item (switcher, a Bot's page revealed, a link) puts the panel on Browser.
  const seen = useRef(st.current)
  useEffect(() => { if (st.current !== seen.current && st.current && owner) setSegment(owner, 'Browser'); seen.current = st.current }, [st.current]) // eslint-disable-line react-hooks/exhaustive-deps
  G.current = seg
  const ids = seg === 'Browser' ? shownIds(st) : [] // another segment: items stay open, web pages stay mounted behind it
  const stageW = Math.round(Math.min(Math.max(clampRatio(st.ratio) * w, SIDE_MIN), Math.max(SIDE_MIN, w - SIDE_MIN)))

  // Items of Bots or crews that no longer exist go.
  useEffect(() => {
    const known = new Set([...agents.map((a) => a.id), ...crews.crews.map((c) => c.id)])
    if (known.size) stageDispatch({ t: 'keep', keep: (i) => known.has(i.botId) })
  }, [agents, crews.crews, st.items])

  // Keys (Mod = ⌘ on Mac, Ctrl elsewhere): ⌘[ ⌘] step through items, Ctrl+Tab goes to the most recent one, Esc leaves a split, ⌘W (close-focus) closes the current item.
  const S = useRef(st); S.current = st
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = S.current
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !s.split || !s.shown) return
        if ((e.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"], .palette') || document.querySelector('[role="dialog"], [role="menu"], .palette, .page-chip-pop')) return // an open popover owns Escape even when focus has left it
        e.preventDefault(); withMotion(() => stageDispatch({ t: 'unsplit' }))
        return
      }
      if (e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && s.items.length > 1) { // with a single item, Ctrl+Tab keeps cycling recent Bots (KeyNav)
        e.preventDefault(); e.stopImmediatePropagation(); stageDispatch({ t: 'recent' })
        return
      }
      if (!(MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey || (e.code !== 'BracketLeft' && e.code !== 'BracketRight')) return
      if ((e.target as HTMLElement | null)?.closest?.('.cm-editor, [data-md-editor]')) return
      e.preventDefault(); stageDispatch({ t: 'step', dir: e.code === 'BracketLeft' ? -1 : 1 })
    }
    window.addEventListener('keydown', onKey, true)
    const offClose = on('close-focus', () => { const s = S.current; if (!s.shown) return; if (G.current !== 'Browser' || !s.current) stageDispatch({ t: 'hide' }); else close(s.current) }) // another segment: ⌘W hides the panel
    // Something wants the composer (Ask <Bot>, a hand-off, ⌘L) while the Stage has the whole window (900px): the chat comes back first.
    const offFocus = on('focus-composer', () => { if (N.current && S.current.shown) { stageDispatch({ t: 'hide' }); setTimeout(() => emit('focus-composer'), 80) } })
    return () => { window.removeEventListener('keydown', onKey, true); offClose(); offFocus() }
  }, [close])

  // Pages that are not shown stay mounted (never display:none), so a page keeps its state; the least recently viewed past the cap are discarded.
  const mru = useRef<string[]>([])
  const shownKey = ids.join('|')
  const kept = useMemo(() => { mru.current = touchMru(mru.current, ids); return keptTabs({ tabs: st.items, shown: ids, mru: mru.current }) }, [shownKey, st.items]) // eslint-disable-line react-hooks/exhaustive-deps
  const { held } = useBotWeb()
  const hold = heldIds(st.items, held)
  const mounted = st.items.filter((i) => ids.includes(i.id) || kept.includes(i.id) || hold.includes(i.id)) // item order is stable: React never moves a mounted page's node (that would reload it)

  const divide = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget, r = root.current!.getBoundingClientRect()
    el.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => stageDispatch({ t: 'ratio', ratio: (r.right - m.clientX) / r.width })
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  const divideKey = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' ? 0.02 : e.key === 'ArrowRight' ? -0.02 : 0
    if (!d) return
    e.preventDefault(); stageDispatch({ t: 'ratio', ratio: st.ratio + d })
  }

  const chat = selectedCrew
    ? <Suspense fallback={null}><CrewView key={selectedCrew.id} /></Suspense>
    : selected ? <Chat key={selected.id} /> : null
  const chatHidden = narrow && on_
  return (
    <div className="chat-stage" ref={root} data-stage={on_ ? 'on' : 'off'} data-narrow={narrow || undefined}>
      <section className="cs-chat" hidden={chatHidden} aria-label="Chat">
        {chat}
        {!on_ && <div className="cs-float">{st.items.length > 0 && <StageSwitcher />}<OpenButton /></div>}
      </section>
      {on_ && !narrow && <div className="stage-divider" role="separator" aria-orientation="vertical" aria-label="Resize Stage" aria-valuenow={Math.round(st.ratio * 100)} tabIndex={0} onPointerDown={divide} onKeyDown={divideKey} />}
      <aside className={`stage${on_ ? '' : ' off'}`} aria-label="Stage" aria-hidden={on_ ? undefined : true} {...(on_ ? {} : { inert: '' })} style={on_ ? (narrow ? undefined : { width: stageW }) : { width: stageW || 480 }}>
        <div className="stage-bar">
          {narrow && <button type="button" className="btn ghost icon" aria-label="Back to chat" onClick={() => stageDispatch({ t: 'hide' })}><span className="stage-back"><Icon name="chevron" size={16} /></span></button>}
          <div className="seg stage-seg" role="group" aria-label="Panel">
            {avail.map((g) => <button key={g} type="button" aria-pressed={g === seg} aria-label={g} title={g} onClick={() => owner && setSegment(owner, g)}><Icon name={SEG_ICON[g]} size={14} /><span className="seg-lbl">{g}</span></button>)}
          </div>
          <span className="spacer" />
          {st.items.length > 0 && <StageSwitcher />}
          <OpenButton />
          <Tip label={`Hide details · ${MAC ? '⌘' : 'Ctrl+'}I`} side="bottom"><button type="button" className="btn ghost icon on" data-shortcut="details" aria-label="Hide details" aria-pressed onClick={toggleStage}><Icon name="panel" /></button></Tip>
        </div>
        <div className="stage-body" data-panes={ids.length}>
          {mounted.map((i) => <Item key={i.id} item={i} slot={ids.indexOf(i.id)} count={ids.length} focused={st.current === i.id} />)}
          {on_ && seg !== 'Browser' && owner && <div className="stage-seg-body"><StagePanel key={`${owner}:${seg}`} tab={{ id: `seg:${owner}:${seg}`, kind: 'pane', botId: owner, ref: seg, title: seg }} /></div>}
          {seg === 'Browser' && ids.length === 0 && (
            <div className="stage-empty"><BrowserFirstRunCard onOpenFavorites={() => emit('open-box')} /><p className="hint">Nothing open. Press Open, or {MAC ? '⌘' : 'Ctrl+'}T.</p></div>
          )}
        </div>
      </aside>
      <BotWebHost />
    </div>
  )
}

function OpenButton({ className = '' }: { className?: string }) {
  return (
    <button type="button" className={`btn primary stage-open ${className}`} aria-label="Open" data-shortcut="thread" onClick={() => emit('open-box')}>
      <Icon name="plus" size={14} /><span>Open</span>
    </button>
  )
}

/** One item in the Stage: shown in its slot, or parked invisible at full size (a page that stays mounted). */
const Item = memo(function Item({ item, slot, count, focused }: { item: StageItem; slot: number; count: number; focused: boolean }) {
  const { agents } = useApp()
  const close = useCloseItem()
  const bot = agents.find((a) => a.id === item.botId)
  const View = tabKindOf(item.kind)?.component
  const hidden = slot < 0
  const props: TabViewProps = useMemo(() => ({
    tab: item, focused, close: () => close(item.id),
    setTitle: (title) => stageDispatch({ t: 'patch', id: item.id, patch: { title } }),
    setDirty: (dirty) => stageDispatch({ t: 'patch', id: item.id, patch: { dirty } }),
  }), [item, focused, close])
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { // an item that unmounts when hidden gets its scroll back (kept pages stay mounted instead)
    const el = root.current
    if (!el || KEEP_KINDS.has(item.kind)) return
    const stop = restoreScroll(item.id, el)
    return () => { stop(); saveScroll(item.id, el) }
  }, [item.id, item.kind])
  const box = hidden || count < 2 ? undefined : { left: slot ? '50%' : 0, width: '50%' }
  const press = useCallback(() => { if (count > 1 && !focused) stageDispatch({ t: 'focus', id: item.id }) }, [count, focused, item.id])
  return (
    <div ref={root} className={`stage-item bot-scope${hidden ? ' kept' : ''}${count > 1 && !hidden ? ' split' : ''}${focused && count > 1 ? ' focused' : ''}`} data-tab={item.id} data-bot={item.botId} data-kind={item.kind}
      role="group" aria-label={`${bot?.name ?? 'Bot'} ${item.kind}`} aria-hidden={hidden || undefined} {...(hidden ? { inert: '' } : {})} style={{ ...botStyleOf(bot), ...box }}
      onPointerDownCapture={press} onFocusCapture={press}>
      {count > 1 && !hidden && <span className="stage-item-x"><TileClose label={tabTitle(item)} onClose={() => close(item.id)} /></span>}
      {View ? <ErrorBoundary fallback={() => <div className="wb-empty" role="status"><p>This could not be shown.</p></div>}><View {...props} /></ErrorBoundary> : <div className="wb-empty" role="status"><p>This kind of item is not available.</p></div>}
    </div>
  )
})
