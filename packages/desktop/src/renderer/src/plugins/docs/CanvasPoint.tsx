import { MATE_COLORS, mateFor } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { Icon } from '../../components/icons'
import { Tip, Button, Menu } from '../../ui'
import { describePoint, placePopover, pointLine, rectToSurface, type OutlineItem, type PointInfo } from '../../lib/canvasPoint'
import { parseCanvasMsg } from '../../lib/canvasState'
import { INK_0 } from '../../lib/artColors'
import { t } from '../../../../shared/i18n'

const CHIPS = ['Make this bigger', 'Change the color', 'Remove this']
const POP = { w: 340, h: 108 }
const INK = INK_0

/** Point-and-ask: the Point button, the frame bridge (point mode lives inside the sandboxed frame, everything crosses by postMessage), the outline over the picked element and the compact composer. `toolbar` goes in the tool bar, `layer` over the frame. */
export function usePointAsk({ frame, z, canvasId, agentId, version, title, enabled }: {
  frame: RefObject<HTMLIFrameElement | null>
  z: number
  canvasId: string
  agentId: string
  version: number
  title: string
  enabled: boolean
}): { toolbar: ReactNode; layer: ReactNode } {
  const { agents } = useApp()
  const bot = agents.find((a) => a.id === agentId)
  const color = bot ? MATE_COLORS[mateFor(bot.id, bot.avatar, bot.isMain).color] : MATE_COLORS.butter
  const [on, setOn] = useState(false)
  const [pin, setPin] = useState<PointInfo | null>(null)
  const [items, setItems] = useState<OutlineItem[]>([])
  const [menu, setMenu] = useState(false)
  const elementsBtn = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState('')
  const [state, setState] = useState<{ sent?: boolean; err?: string }>({})
  const area = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const post = (m: Record<string, unknown>) => { try { frame.current?.contentWindow?.postMessage(m, '*') } catch { /* frame gone */ } }
  const off = () => { setOn(false); setPin(null); setMenu(false); setDraft(''); setState({}) }
  const live = on && enabled

  useEffect(() => { if (!enabled) off() }, [enabled])
  useEffect(() => { setPin(null) }, [version]) // a new version reloads the frame: the picked element is gone
  useEffect(() => { post({ t: 'canvas-point-mode', on: live, color }) }, [live, color]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live) return
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = parseCanvasMsg(e.data)
      if (!m) return
      if (m.t === 'canvas-point') { setPin(m); setMenu(false); setDraft(''); setState({}) }
      else if (m.t === 'canvas-point-rect') setPin((p) => (p ? { ...p, rect: m.rect } : p))
      else if (m.t === 'canvas-point-exit') off()
      else if (m.t === 'canvas-outline') setItems(m.items)
      else if (m.t === 'canvas-point-ready') { setPin(null); post({ t: 'canvas-point-mode', on: true, color }) } // the frame reloaded
    }
    // capture + preventDefault: Esc ends point mode and does not also close the viewer (escClose skips a handled key)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); off() } }
    window.addEventListener('message', onMsg)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('message', onMsg); window.removeEventListener('keydown', onKey, true) }
  }, [live, color]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (pin) input.current?.focus() }, [pin?.sel]) // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    const ask = draft.trim()
    if (!pin || !ask) return
    const { sel, tag, kind, name, role, text } = pin
    try {
      setState({})
      await api.sendPrompt(agentId, pointLine(pin, title, ask), undefined, undefined, { kind: 'canvas', id: canvasId, version, point: { sel, tag, kind, name, role, text } })
      setState({ sent: true })
      setTimeout(off, 700)
    } catch (e) { setState({ err: errText(e) }) }
  }

  const toolbar = enabled ? (
    <>
      <Tip label={on ? t('Stop pointing (Esc)') : t('Point at part of the page to ask for a change')}>
        <Button type="button" aria-pressed={on} aria-label={t('Point at part of the page to ask for a change')} style={on ? { background: color, color: INK } : undefined} onClick={() => (on ? off() : setOn(true))} variant="ghost" size="sm" className="canvas-point-btn">
          <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><polygon points="4,2 4,16 8,12.6 10.6,18 13,16.9 10.4,11.6 15.6,11.4" fill="currentColor" /></svg>{t('Point')}
        </Button>
      </Tip>
      {on && items.length > 0 && (
        <div className="canvas-elements">
          <Button ref={elementsBtn} type="button" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} variant="ghost" size="sm">{t('Elements')}</Button>
          {menu && <Menu anchor={elementsBtn} side="top" align="start" label={t('Page elements')} onClose={() => setMenu(false)} items={items.map((it) => ({ label: it.label, onSelect: () => post({ t: 'canvas-point-select', sel: it.sel }) }))} />}
        </div>
      )}
    </>
  ) : null

  const r = pin ? rectToSurface(pin.rect, z) : null
  const a = { w: area.current?.clientWidth ?? 800, h: area.current?.clientHeight ?? 600 } // ponytail: read at render; a pure resize re-places on the next frame message
  // 8px of air on every side, and narrower than the surface when the pane is: at 340px it ran edge to edge
  const popW = Math.min(POP.w, a.w - 16)
  const p0 = r ? placePopover({ ...r, x: r.x - 8, y: r.y - 8 }, { w: a.w - 16, h: a.h - 16 }, { w: popW, h: POP.h }) : null
  const pos = p0 ? { ...p0, left: p0.left + 8, top: p0.top + 8 } : null
  const who = describePoint(pin ?? { kind: 'part', name: '', tag: '' })
  const layer = live ? (
    <div ref={area} className="canvas-point-layer">
      {r && pin && pos && (
        <>
          <div className="canvas-point-box" aria-hidden="true" style={{ left: r.x, top: r.y, width: r.w, height: r.h, borderColor: color }} />
          <div className="canvas-point-tag" aria-hidden="true" style={{ left: r.x, top: Math.max(0, r.y - 22), background: color }}>{pin.kind}{pin.name ? ` · ${pin.name}` : ''}</div>
          <form className="canvas-point-pop" aria-label={`Ask ${bot?.name ?? 'the Bot'} to change ${who}`} style={{ left: pos.left, top: pos.top, width: popW, borderColor: color }} onSubmit={(e) => { e.preventDefault(); void send() }}>
            <div className="row gap">
              <BotCrewmate agent={bot ?? { id: agentId, name: 'Bot' }} mood="idle" size={20} />
              <input ref={input} className="input grow" aria-label={`Ask ${bot?.name ?? 'the Bot'} to change this`} placeholder={`Ask ${bot?.name ?? 'the Bot'} to change this…`} value={draft} maxLength={1000} onChange={(e) => setDraft(e.target.value)} />
              <button type="submit" className="canvas-point-send" aria-label={`Send to ${bot?.name ?? 'the Bot'}`} disabled={!draft.trim() || state.sent} style={{ background: color, color: INK }}><Icon name={state.sent ? 'check' : 'send'} size={14} /></button>
            </div>
            <div className="canvas-point-chips">
              {state.err ? <span className="hint" role="alert">{state.err}</span> : CHIPS.map((c) => <button key={c} type="button" className="canvas-point-chip" onClick={() => { setDraft(c); input.current?.focus() }}>{c}</button>)}
            </div>
          </form>
        </>
      )}
    </div>
  ) : null
  return { toolbar, layer }
}
