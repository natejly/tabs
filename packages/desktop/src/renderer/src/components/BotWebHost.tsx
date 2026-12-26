import { createElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { botPartition } from '@boathouse/protocol'
import { agentPartition } from '../../../shared/previewUrl'
import { webLabel } from '../../../shared/webUrl'
import { api } from '../api'
import { useApp } from '../context'
import { Avatar, Button } from '../ui'
import { PickOverlay } from './PickOverlay'
import { setPageContext } from '../lib/pageContext'
import { emit } from '../lib/bus'
import type { PickedElement } from '../../../shared/pickElement'
import type { Annotated } from './PickOverlay'
import { sameBox, type Box } from '../lib/viewBounds'
import { addBotWeb, botWebLayer, clearBotWebPresence, botWebSlot, subscribeBotWebSlots, hasBotWeb, inLayer, registerBotWebCtl, removeBotWeb, setBotWebAct, setBotWebGuest, setBotWebLayer, setBotWebPage, setBotWebPicking, useBotWeb, type BotWebEntry } from '../lib/botWeb'
import { botStyleOf } from '../lib/botColor'
import { feedSend, useBrowserFeed } from '../lib/browserFeed'
import { presentTense } from '../lib/browserTabs'
import { itemId, openItem, stageDispatch, useStage } from '../lib/stage'
import { noteOwnerInput, useOwnerDriving } from '../lib/ownerDriving'
import { openWebTab } from '../lib/webTab'
import { listenRecording } from '../lib/tabRecorder'
import { agentPageClosed } from '../lib/agentPages'
import { t } from '../../../shared/i18n'
import './botweb.css'

interface Webview extends HTMLElement { capturePage(): Promise<{ toDataURL(): string }>; getURL(): string; getTitle(): string; getWebContentsId(): number; goBack(): void; goForward(): void; reload(): void; canGoBack(): boolean; canGoForward(): boolean }
const OFF = { left: 0, top: 0, width: 1280, height: 800, opacity: 0 } // not shown: full size and in the viewport at opacity 0 so it keeps painting (display:none and visibility:hidden both stop it, and a screenshot or click then never answers)

/** One Bot page. Mounted while its tab exists; moved over its pane when shown, parked full-size and invisible otherwise. */
function BotWebview({ e, layer }: { e: BotWebEntry; layer: HTMLElement | null }) {
  const wv = useRef<Webview | null>(null)
  const { held, picking, pages } = useBotWeb()
  const { select } = useApp()
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const id = itemId('botweb', e.key)
  useEffect(() => {
    const el = wv.current
    if (!el) return
    const ready = () => { try { const g = el.getWebContentsId(); setBotWebGuest(e.key, g); void window.desktop.botweb?.ready(e.key, g) } catch { /* not attached */ } }
    const title = () => {
      try {
        const t = el.getTitle(), u = el.getURL()
        stageDispatch({ t: 'patch', id, patch: { title: t || webLabel(u) } })
        setBotWebPage(e.key, { url: u, title: t, canBack: el.canGoBack(), canForward: el.canGoForward() })
      } catch { /* gone */ }
    }
    const evs = ['page-title-updated', 'did-navigate', 'did-navigate-in-page', 'did-stop-loading']
    el.addEventListener('dom-ready', ready, { once: true })
    for (const n of evs) el.addEventListener(n, title)
    const off = registerBotWebCtl(e.key, { back: () => { try { el.goBack() } catch { /* not attached */ } }, forward: () => { try { el.goForward() } catch { /* not attached */ } }, reload: () => { try { el.reload() } catch { /* not attached */ } }, capture: async () => (await el.capturePage()).toDataURL() })
    return () => { el.removeEventListener('dom-ready', ready); for (const n of evs) el.removeEventListener(n, title); off() }
  }, [e.key, id])
  // Follow the pane's stage (it moves with the Stage's divider and split, so poll the frame; two rect reads per frame at most).
  // Per frame only while something moves or the pointer/keys are busy; a still page is checked 4x a second, and not at all while the window is hidden.
  useEffect(() => {
    let raf = 0, timer = 0, still = 0, last: Box | null = null
    const tick = () => {
      raf = timer = 0
      if (document.hidden) { timer = window.setTimeout(tick, 1000); return } // a hidden window paints nothing: check once a second in case visibilitychange is missed (Chromium can skip it for occluded windows)
      const before = last
      const slot = botWebSlot(e.key)
      if (!slot || !layer || slot.closest('.kept, .stage.off')) { last = null; setBox((b) => (b ? null : b)) } // parked: a held page stays mounted while its item is not on show
      else {
        const b = inLayer(slot.getBoundingClientRect(), layer)
        if (wv.current && !sameBox(last, b)) { last = b; Object.assign(wv.current.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` }) } // straight to the element: waiting on a React render left the page one frame
        setBox((p) => (sameBox(p, b) ? p : b))
      }
      still = sameBox(before, last) ? still + 1 : 0
      if (still < 30) raf = requestAnimationFrame(tick)
      else timer = window.setTimeout(tick, 250)
    }
    const wake = () => { still = 0; if (timer) { clearTimeout(timer); timer = 0 } if (!raf) raf = requestAnimationFrame(tick) }
    // Window focus too: a page opened from outside (a Bot, the API) while the window was in the background only moved over its pane on the next pointer or key event, i.e. when the owner clicked the window.
    const evs = ['pointermove', 'pointerup', 'keydown', 'resize', 'transitionrun', 'animationstart', 'animationend', 'focus'] as const
    for (const n of evs) window.addEventListener(n, wake, { capture: true, passive: true })
    document.addEventListener('visibilitychange', wake)
    // A slot claimed or released, and any size change of the slot, moves the page without input: follow both directly.
    const ro = new ResizeObserver(wake)
    if (layer) ro.observe(layer)
    const seen = new Set<Element>()
    const onStore = () => { const slot = botWebSlot(e.key); if (slot && !seen.has(slot)) { seen.add(slot); ro.observe(slot) } wake() }
    const offStore = subscribeBotWebSlots(onStore); onStore()
    tick() // place the page now, not on the next frame
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); for (const n of evs) window.removeEventListener(n, wake, true); document.removeEventListener('visibilitychange', wake); offStore(); ro.disconnect() }
  }, [e.key, layer])
  const mine = !!held[e.key]
  // "Point at" on a Bot page or Preview (the owner looking at it): the layer catches the owner's pointer in the app window, so the page (and the Bot driving it) never sees the picking click. The result goes only to this Bot's composer, as a chip the owner sends or removes.
  const pickOn = !!picking[e.key] && !!box && e.wc !== undefined
  const at = pages[e.key]?.url
  const last = useRef(at)
  useEffect(() => { if (last.current !== at) { last.current = at; setBotWebPicking(e.key, false) } }, [at, e.key]) // a navigation ends it
  useEffect(() => { if (!box) setBotWebPicking(e.key, false) }, [!box, e.key]) // eslint-disable-line react-hooks/exhaustive-deps -- parked or closed pane
  const stopPick = useCallback(() => setBotWebPicking(e.key, false), [e.key])
  const picked = (el: PickedElement) => annotated({ annotation: { note: '', regions: [], marks: [], more: [] }, element: el })
  const annotated = (a: Annotated) => {
    setBotWebPicking(e.key, false)
    const el = a.element, url = el?.url ?? at ?? ''
    setPageContext(e.agentId, { title: el?.title || webLabel(url), url, ...(el ? { element: el } : {}), ...(a.annotation.more.length || a.annotation.regions.length || a.annotation.marks.length || a.annotation.styles?.length || a.annotation.note ? { annotation: a.annotation } : {}), note: 'Only what you marked on the page is attached.' })
    if (a.shot) emit('composer-add-image', { agentId: e.agentId, image: a.shot })
    if (document.querySelector('.chat-stage')?.hasAttribute('data-narrow')) stageDispatch({ t: 'hide' })
    select(e.agentId); emit('focus-composer', { at: Date.now() })
    if (a.send) setTimeout(() => emit('composer-send', { agentId: e.agentId }), 300)
  }
  return <>
    {createElement('webview', {
      ref: wv, partition: e.preview ? agentPartition(e.agentId) : botPartition(e.agentId), src: e.url, className: 'bw-view', 'data-key': e.key, ...(e.preview ? {} : { allowpopups: 'true' }),
      style: box ? { ...box } : { ...OFF },
      // Watch-only until Take over: the owner can follow along without their scroll or clicks pausing the Bot. Parked pages are inert too (an invisible full-size page must not catch clicks).
      ...(box && mine ? {} : { inert: '' }),
    })}
    {box && <Overlay e={e} box={box} />}
    {pickOn && box && e.wc !== undefined && <div className="bw-pick" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}><PickOverlay guestId={e.wc} onPick={picked} onAnnotate={annotated} onCancel={stopPick} /></div>}
  </>
}

const RING_MS = 2200
/** What the Bot is doing on its page, drawn above the webview (the page is a separate surface, so this lives in the same layer): a Bot-colored ring on the element it acts on, one short caption, and the hint while you only watch. */
function Overlay({ e, box }: { e: BotWebEntry; box: { left: number; top: number; width: number; height: number } }) {
  const { agents } = useApp()
  const { acts, held, down } = useBotWeb()
  const full = useStage().full
  const { state } = useBrowserFeed(e.agentId, true)
  const bot = agents.find((a) => a.id === e.agentId)
  const act = acts[e.key]
  const [, tick] = useState(0)
  useEffect(() => { if (!act) return; const t = setTimeout(() => tick((n) => n + 1), Math.max(0, RING_MS - (Date.now() - act.at)) + 20); return () => clearTimeout(t) }, [act])
  const lit = !!state?.desktop && e.wc !== undefined && `t${e.wc}` === state.tabId // the tab the Bot last acted on
  const mine = !!held[e.key]
  const you = useOwnerDriving(e.wc)
  const tab = e.wc !== undefined ? `t${e.wc}` : undefined
  const working = bot?.status === 'working' || bot?.status === 'thinking'
  const fresh = !!act && Date.now() - act.at < RING_MS
  const step = state?.steps.find((s) => s.state === 'current')
  // The action's own step names its target ("Clicking Add to cart"); a read after it must not hide that while the ring is up.
  const acting = fresh && act ? [...(state?.steps ?? [])].reverse().find((s) => (act.kind === 'click' ? /^Clicked /.test(s.text) : /^Typing/.test(s.text))) : undefined
  const asked = !!state?.asks?.some((a) => a.tab === tab) // waiting on you: not driving
  const driving = lit && !mine && working && !down && !you && !asked // presence: cursor, edge and pill while the Bot acts here and the relay is up
  const caption = !down && lit && !mine && !you && !asked && (fresh || working) ? (acting ? presentTense(acting.text) : step ? presentTense(step.text) : act ? act.caption : '') : ''
  const rect = !down && lit && !mine && fresh && act ? { x: Math.max(0, act.rect.x - 2), y: Math.max(0, act.rect.y - 2), w: Math.min(box.width, act.rect.w + 4), h: Math.min(box.height, act.rect.h + 4) } : null
  const takeOver = () => { feedSend(e.agentId, { t: 'control', on: true, ...(tab ? { tab } : {}) }) }
  const paused = you && lit && !mine && working && !down // you are on the page the Bot was acting on: it waits
  if (!caption && !rect && !driving && !(paused && full)) return null
  const below = rect ? rect.y + rect.h + 40 < box.height : true
  const cap: CSSProperties = rect
    ? { left: Math.min(Math.max(0, rect.x), Math.max(0, box.width - 240)), top: below ? rect.y + rect.h + 8 : Math.max(0, rect.y - 32) }
    : { left: '50%', top: 8, transform: 'translateX(-50%)' }
  // The cursor sits at the centre of the last box the relay really acted on (a refused or stale action never moves it).
  const cur = driving && act ? { x: Math.min(box.width - 4, Math.max(0, act.rect.x + act.rect.w / 2)), y: Math.min(box.height - 4, Math.max(0, act.rect.y + act.rect.h / 2)) } : null
  const name = bot?.name ?? 'The Bot'
  return (
    <div className="bw-ov bot-scope" style={{ ...botStyleOf(bot), left: box.left, top: box.top, width: box.width, height: box.height }}>
      {driving && <div className="bw-edge" data-testid="act-edge" aria-hidden="true" />}
      {rect && <div className="bw-ring" data-testid="act-ring" aria-hidden="true" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />}
      {cur && <div className="bw-cursor" data-testid="act-cursor" aria-hidden="true" style={{ left: cur.x, top: cur.y }}>
        <svg width="16" height="20" viewBox="0 0 16 20"><path d="M1 1 L1 15 L5 11.5 L8 18.5 L10.6 17.4 L7.6 10.6 L13 10.4 Z" fill="var(--bot)" stroke="var(--white)" strokeWidth="1.2" strokeLinejoin="round" /></svg>
        {bot && <span className="bw-cursor-face"><Avatar agent={bot} size={12} /></span>}
      </div>}
      {caption && <div className="bw-cap" data-testid="act-caption" aria-hidden="true" style={cap}><span className="bw-cap-dot" />{caption}</div>}
      {paused && full && <div className="bw-pill quiet" data-testid="you-driving" role="status">{t("You're driving. {name} is paused.", { name })}</div>}
      {driving && full && <div className="bw-pill" data-testid="stop-pill" role="group" aria-label={`${name} is driving`}>
        {bot && <Avatar agent={bot} size={16} />}
        <span className="bw-pill-t">{t('{name} is driving', { name })}</span>
        <Button size="sm" variant="secondary" onClick={takeOver}>{t('Take over')}</Button>
        <Button size="sm" variant="secondary" aria-label={`Stop ${name}`} onClick={() => { api.interrupt(e.agentId).catch(() => {}) }}>{t('Stop')}</Button>
      </div>}
    </div>
  )
}

/** Renders `children` in the webview layer at the anchor's edge: popovers over a Bot page must sit above the page itself. */
export function LayerPortal({ anchor, align = 'right', children }: { anchor: HTMLElement | null; align?: 'left' | 'right'; children: ReactNode }) {
  useBotWeb() // the layer registers after first paint
  const layer = botWebLayer()
  const [at, setAt] = useState<{ top: number; left?: number; right?: number } | null>(null)
  useLayoutEffect(() => {
    if (!anchor || !layer) return
    const a = inLayer(anchor.getBoundingClientRect(), layer), l = layer.offsetWidth
    setAt({ top: a.top + a.height + 4, ...(align === 'right' ? { right: l - a.left - a.width } : { left: a.left }) })
  }, [anchor, layer, align])
  return layer && at ? createPortal(<div className="bw-pop bot-scope" style={at}>{children}</div>, layer) : null
}

/**
 * The Bot's pages as Boathouse tabs: main (main/botRelay.ts) asks for one, this mounts its webview in the Bot's own session and reports it back.
 * Tabs open in the background (never focused) and stay mounted off-screen when not shown. A page the owner closes is told to main.
 */
export function BotWebHost() {
  const { entries } = useBotWeb()
  const { settings } = useApp()
  const recPrefs = useRef<{ fps: 30 | 60; overlays: boolean; keepDays?: number }>({ fps: 30, overlays: false })
  recPrefs.current = { fps: settings.browserRecordingFps === 60 ? 60 : 30, overlays: settings.browserRecordingOverlays === true, keepDays: settings.browserArtifactsAfterDays }
  useEffect(() => listenRecording(() => recPrefs.current), []) // a Bot's recording_start / recording_stop, and the input of any tab being recorded
  const wb = useStage()
  const layer = useRef<HTMLDivElement>(null)
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  useEffect(() => { setEl(layer.current); setBotWebLayer(layer.current); return () => setBotWebLayer(null) }, [])
  useEffect(() => {
    const d = window.desktop.botweb
    if (!d) return
    const offs = [
      d.onOpen((m) => { addBotWeb(m); openItem({ kind: 'botweb', ref: m.key, botId: m.agentId, title: webLabel(m.url) || 'Bot browser' }, { focus: false }) }), // whether it shows: lib/agentPages.ts, once the server says who opened it
      d.onClose((m) => { agentPageClosed(itemId('botweb', m.key)); removeBotWeb(m.key); stageDispatch({ t: 'close', id: itemId('botweb', m.key) }) }),
      d.onReveal((m) => stageDispatch({ t: 'focus', id: itemId('botweb', m.key) })),
      d.onAct((m) => setBotWebAct(m.key, m)),
      d.onRelayClosed(() => clearBotWebPresence()),
      d.onOwnerInput((m) => noteOwnerInput(m.guestId)),
      d.onOpenOwner((m) => openWebTab(m.agentId, m.url, { background: true })), // a Bot handed its page back: it opens as the owner's tab, in the background (the Bot's doing, not the owner's)
    ]
    return () => offs.forEach((f) => f())
  }, [])
  // The Stage is the truth: an item the owner closed ends its page (main is told), and a restored item with no page behind it goes.
  useEffect(() => {
    for (const e of entries) if (!wb.items.some((t) => t.id === itemId('botweb', e.key))) { removeBotWeb(e.key); void window.desktop.botweb?.closed(e.key) }
    for (const t of wb.items) if (t.kind === 'botweb' && !hasBotWeb(t.ref)) stageDispatch({ t: 'close', id: t.id })
  }, [wb.items, entries])
  return <div ref={layer} className="bw-layer">{entries.map((e) => <BotWebview key={e.key} e={e} layer={el} />)}</div>
}
