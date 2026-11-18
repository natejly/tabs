import { createElement, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { botPartition } from '@boathouse/protocol'
import { webLabel } from '../../../shared/webUrl'
import { api } from '../api'
import { useApp } from '../context'
import { Avatar, Button } from '../ui'
import { addBotWeb, botWebLayer, clearBotWebPresence, setBotWebPrompt, botWebSlot, hasBotWeb, registerBotWebCtl, removeBotWeb, setBotWebAct, setBotWebGuest, setBotWebLayer, setBotWebPage, useBotWeb, type BotWebEntry } from '../lib/botWeb'
import { botStyleOf } from '../lib/botColor'
import { feedSend, useBrowserFeed } from '../lib/browserFeed'
import { presentTense } from '../lib/browserTabs'
import { itemId, openItem, stageDispatch, useStage } from '../lib/stage'
import './botweb.css'

interface Webview extends HTMLElement { capturePage(): Promise<{ toDataURL(): string }>; getURL(): string; getTitle(): string; getWebContentsId(): number; goBack(): void; goForward(): void; reload(): void; canGoBack(): boolean; canGoForward(): boolean }
const OFF = { left: 0, top: 0, width: 1280, height: 800, opacity: 0 } // not shown: full size and in the viewport at opacity 0 so it keeps painting (display:none and visibility:hidden both stop it, and a screenshot or click then never answers)

/** One Bot page. Mounted while its tab exists; moved over its pane when shown, parked full-size and invisible otherwise. */
function BotWebview({ e, layer }: { e: BotWebEntry; layer: HTMLElement | null }) {
  const wv = useRef<Webview | null>(null)
  const { held } = useBotWeb()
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
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const slot = botWebSlot(e.key)
      if (!slot || !layer || slot.closest('.kept, .stage.off')) setBox((b) => (b ? null : b)) // parked: a held page stays mounted while its item is not on show
      else {
        const s = slot.getBoundingClientRect(), l = layer.getBoundingClientRect()
        const b = { left: Math.round(s.left - l.left), top: Math.round(s.top - l.top), width: Math.round(s.width), height: Math.round(s.height) }
        setBox((p) => (p && p.left === b.left && p.top === b.top && p.width === b.width && p.height === b.height ? p : b))
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [e.key, layer])
  const mine = !!held[e.key]
  return <>
    {createElement('webview', {
      ref: wv, partition: botPartition(e.agentId), src: e.url, className: 'bw-view', 'data-key': e.key,
      style: box ? { ...box } : { ...OFF },
      // view-only unless the owner took over: no pointer, no focus (inert) so a stray click or Tab never reaches the Bot's page
      ...(box && mine ? {} : { inert: '' }),
    })}
    {box && <Overlay e={e} box={box} />}
  </>
}

const RING_MS = 2200
/** What the Bot is doing on its page, drawn above the webview (the page is a separate surface, so this lives in the same layer): a Bot-colored ring on the element it acts on, one short caption, and the hint while you only watch. */
function Overlay({ e, box }: { e: BotWebEntry; box: { left: number; top: number; width: number; height: number } }) {
  const { agents } = useApp()
  const { acts, hover, held, down, prompt } = useBotWeb()
  const full = useStage().full
  const { state } = useBrowserFeed(e.agentId, true)
  const bot = agents.find((a) => a.id === e.agentId)
  const act = acts[e.key]
  const [, tick] = useState(0)
  useEffect(() => { if (!act) return; const t = setTimeout(() => tick((n) => n + 1), Math.max(0, RING_MS - (Date.now() - act.at)) + 20); return () => clearTimeout(t) }, [act])
  const lit = !!state?.desktop && e.wc !== undefined && `t${e.wc}` === state.tabId // the tab the Bot last acted on
  const mine = !!held[e.key]
  const tab = e.wc !== undefined ? `t${e.wc}` : undefined
  const working = bot?.status === 'working' || bot?.status === 'thinking'
  const fresh = !!act && Date.now() - act.at < RING_MS
  const step = state?.steps.find((s) => s.state === 'current')
  // The action's own step names its target ("Clicking Add to cart"); a read after it must not hide that while the ring is up.
  const acting = fresh && act ? [...(state?.steps ?? [])].reverse().find((s) => (act.kind === 'click' ? /^Clicked /.test(s.text) : /^Typing/.test(s.text))) : undefined
  const driving = lit && !mine && working && !down // presence: cursor, edge and pill while the Bot acts here and the relay is up
  const caption = !down && lit && !mine && (fresh || working) ? (acting ? presentTense(acting.text) : step ? presentTense(step.text) : act ? act.caption : '') : ''
  const rect = !down && lit && !mine && fresh && act ? { x: Math.max(0, act.rect.x - 2), y: Math.max(0, act.rect.y - 2), w: Math.min(box.width, act.rect.w + 4), h: Math.min(box.height, act.rect.h + 4) } : null
  const hint = !!hover[e.key] && !mine && !!state?.desktop
  const ask = prompt[e.key]
  const takeOver = () => { setBotWebPrompt(e.key, null); feedSend(e.agentId, { t: 'control', on: true, ...(tab ? { tab } : {}) }) }
  useEffect(() => { if (ask && !driving) setBotWebPrompt(e.key, null) }, [ask, driving, e.key]) // the Bot stopped or you took over: the prompt has nothing left to say
  useEffect(() => {
    if (!ask) return
    const k = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); setBotWebPrompt(e.key, null) } }
    document.addEventListener('keydown', k, true)
    return () => document.removeEventListener('keydown', k, true)
  }, [ask, e.key])
  if (!caption && !rect && !hint && !driving) return null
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
        <svg width="16" height="20" viewBox="0 0 16 20"><path d="M1 1 L1 15 L5 11.5 L8 18.5 L10.6 17.4 L7.6 10.6 L13 10.4 Z" fill="var(--bot)" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" /></svg>
        {bot && <span className="bw-cursor-face"><Avatar agent={bot} size={12} /></span>}
      </div>}
      {caption && <div className="bw-cap" data-testid="act-caption" aria-hidden="true" style={cap}><span className="bw-cap-dot" />{caption}</div>}
      {hint && !(driving && full) && <div className="bw-hint">You&apos;re watching. Take over to click.</div>}
      {driving && full && <div className="bw-pill" data-testid="stop-pill" role="group" aria-label={`${name} is driving`}>
        {bot && <Avatar agent={bot} size={16} />}
        <span className="bw-pill-t">{name} is driving</span>
        <Button size="sm" variant="secondary" onClick={takeOver}>Take over</Button>
        <Button size="sm" variant="secondary" aria-label={`Stop ${name}`} onClick={() => { api.interrupt(e.agentId).catch(() => {}) }}>Stop</Button>
      </div>}
      {ask && driving && <div className="bw-take" data-testid="take-over-prompt" role="group" aria-label={`${name} is driving`} style={{ left: Math.min(Math.max(0, ask.x), Math.max(0, box.width - 280)), top: Math.min(Math.max(0, ask.y), Math.max(0, box.height - 56)) }}>
        <span className="bw-take-t">{name} is driving.</span>
        <Button size="sm" variant="primary" autoFocus onClick={takeOver}>Take over</Button>
        <Button size="sm" variant="ghost" onClick={() => setBotWebPrompt(e.key, null)}>Keep watching</Button>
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
    const a = anchor.getBoundingClientRect(), l = layer.getBoundingClientRect()
    setAt({ top: Math.round(a.bottom - l.top + 4), ...(align === 'right' ? { right: Math.round(l.right - a.right) } : { left: Math.round(a.left - l.left) }) })
  }, [anchor, layer, align])
  return layer && at ? createPortal(<div className="bw-pop bot-scope" style={at}>{children}</div>, layer) : null
}

/**
 * The Bot's pages as Boathouse tabs: main (main/botRelay.ts) asks for one, this mounts its webview in the Bot's own session and reports it back.
 * Tabs open in the background (never focused) and stay mounted off-screen when not shown. A page the owner closes is told to main.
 */
export function BotWebHost() {
  const { entries } = useBotWeb()
  const wb = useStage()
  const layer = useRef<HTMLDivElement>(null)
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  useEffect(() => { setEl(layer.current); setBotWebLayer(layer.current); return () => setBotWebLayer(null) }, [])
  useEffect(() => {
    const d = window.desktop.botweb
    if (!d) return
    const offs = [
      d.onOpen((m) => { addBotWeb(m); openItem({ kind: 'botweb', ref: m.key, botId: m.agentId, title: webLabel(m.url) || 'Bot browser' }, { focus: false }) }),
      d.onClose((m) => { removeBotWeb(m.key); stageDispatch({ t: 'close', id: itemId('botweb', m.key) }) }),
      d.onReveal((m) => stageDispatch({ t: 'focus', id: itemId('botweb', m.key) })),
      d.onAct((m) => setBotWebAct(m.key, m)),
      d.onRelayClosed(() => clearBotWebPresence()),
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
