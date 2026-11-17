import { createElement, useEffect, useRef, useState } from 'react'
import { botPartition } from '@boathouse/protocol'
import { webLabel } from '../../../shared/webUrl'
import { addBotWeb, botWebSlot, hasBotWeb, removeBotWeb, setBotWebGuest, useBotWeb, type BotWebEntry } from '../lib/botWeb'
import { itemId, openItem, stageDispatch, useStage } from '../lib/stage'
import './botweb.css'

interface Webview extends HTMLElement { getURL(): string; getTitle(): string; getWebContentsId(): number }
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
    const title = () => { try { const t = el.getTitle(); stageDispatch({ t: 'patch', id, patch: { title: t || webLabel(el.getURL()) } }) } catch { /* gone */ } }
    el.addEventListener('dom-ready', ready, { once: true })
    for (const n of ['page-title-updated', 'did-navigate', 'did-stop-loading']) el.addEventListener(n, title)
    return () => { el.removeEventListener('dom-ready', ready); for (const n of ['page-title-updated', 'did-navigate', 'did-stop-loading']) el.removeEventListener(n, title) }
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
  return createElement('webview', {
    ref: wv, partition: botPartition(e.agentId), src: e.url, className: 'bw-view', 'data-key': e.key,
    style: box ? { ...box } : { ...OFF },
    // view-only unless the owner took over: no pointer, no focus (inert) so a stray click or Tab never reaches the Bot's page
    ...(box && mine ? {} : { inert: '' }),
  })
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
  useEffect(() => setEl(layer.current), [])
  useEffect(() => {
    const d = window.desktop.botweb
    if (!d) return
    const offs = [
      d.onOpen((m) => { addBotWeb(m); openItem({ kind: 'botweb', ref: m.key, botId: m.agentId, title: webLabel(m.url) || 'Bot browser' }, { focus: false }) }),
      d.onClose((m) => { removeBotWeb(m.key); stageDispatch({ t: 'close', id: itemId('botweb', m.key) }) }),
      d.onReveal((m) => stageDispatch({ t: 'focus', id: itemId('botweb', m.key) })),
    ]
    return () => offs.forEach((f) => f())
  }, [])
  // The Stage is the truth: an item the owner closed ends its page (main is told), and a restored item with no page behind it goes.
  useEffect(() => {
    for (const e of entries) if (!wb.items.some((t) => t.id === itemId('botweb', e.key))) { removeBotWeb(e.key); void window.desktop.botweb?.closed(e.key) }
    for (const t of wb.items) if (t.kind === 'botweb' && !hasBotWeb(t.ref)) stageDispatch({ t: 'close', id: t.id })
  }, [wb.items, entries])
  return <div ref={layer} className="bw-layer" aria-hidden={entries.length ? undefined : true}>{entries.map((e) => <BotWebview key={e.key} e={e} layer={el} />)}</div>
}
