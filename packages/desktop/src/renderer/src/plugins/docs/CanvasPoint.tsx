import { MATE_COLORS, mateFor } from '@boathouse/protocol'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react'
import { api, errText } from '../../api'
import { useAppOptional } from '../../context'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { Icon } from '../../components/icons'
import { Tip, Button, Menu } from '../../ui'
import { MAX_PINS, describePoint, pinsLine, placePopover, pointLine, pointedRef, rectToSurface, type OutlineItem, type PointInfo, type PointPin, type PointRect } from '../../lib/canvasPoint'
import { loadPins, savePins, takePointRequest, useCanvasPins } from '../../lib/canvasPins'
import { useAskTarget } from '../../components/viewer/SelectionBar'
import { parseCanvasMsg } from '../../lib/canvasState'
import { INK_0 } from '../../lib/artColors'
import { t, tn } from '../../../../shared/i18n'

const CHIPS = ['Make this bigger', 'Change the color', 'Remove this']
const POP = { w: 340, h: 142 }
const INK = INK_0

/** Point-and-ask: the Point button, the frame bridge (point mode lives inside the sandboxed frame, everything crosses by postMessage), the outline over the picked element, the compact composer, the notes waiting to be sent and the button over selected words. `toolbar` goes in the tool bar, `layer` over the frame. */
export function usePointAsk({ frame, z, canvasId, agentId, version, title, enabled, onCramped, allNotes = true }: {
  frame: RefObject<HTMLIFrameElement | null>
  z: number
  canvasId: string
  agentId: string
  version: number
  title: string
  enabled: boolean
  /** Point was pressed where the popover does not fit: true = handled elsewhere. */
  onCramped?(): boolean
  /** False (a chat card): notes made on another version stay out of sight until Point is pressed here. */
  allNotes?: boolean
}): { toolbar: ReactNode; layer: ReactNode } {
  const app = useAppOptional() // none in the tests' bare card
  const bot = app?.agents.find((a) => a.id === agentId)
  const color = bot ? MATE_COLORS[mateFor(bot.id, bot.avatar, bot.isMain).color] : MATE_COLORS.butter
  const target = useAskTarget(agentId)
  const [on, setOn] = useState(false)
  const [pin, setPin] = useState<PointInfo | null>(null)
  const [items, setItems] = useState<OutlineItem[]>([])
  const [menu, setMenu] = useState(false)
  const elementsBtn = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState('')
  const [state, setState] = useState<{ sent?: boolean; busy?: boolean; err?: string }>({})
  const [list, setList] = useState(false)
  const [gone, setGone] = useState<number[]>([])
  const [words, setWords] = useState<{ text: string; rect: PointRect } | null>(null)
  const pins = useCanvasPins(canvasId)
  const area = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const sendBtn = useRef<HTMLButtonElement>(null)
  const post = (m: Record<string, unknown>) => { try { frame.current?.contentWindow?.postMessage(m, '*') } catch { /* frame gone */ } }
  const off = () => { setOn(false); setPin(null); setMenu(false); setDraft(''); setState({}) }
  const live = on && enabled
  const shown = enabled && pins.length > 0 && (allNotes || on || pins.some((p) => p.version === version))
  const marks = () => post({ t: 'canvas-point-pins', color, pins: shown ? loadPins(canvasId).map(({ sel, tag, name }) => ({ sel, tag, name })) : [] })

  useEffect(() => { if (!enabled) { off(); setWords(null) } }, [enabled])
  useEffect(() => { if (enabled && takePointRequest(canvasId)) setOn(true) }, [canvasId, enabled])
  useEffect(() => { setPin(null); setWords(null) }, [version]) // a new version reloads the frame: the picked element is gone
  useEffect(() => { post({ t: 'canvas-point-mode', on: live, color }) }, [live, color]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { marks() }, [pins, shown, color, version]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!pins.length) setList(false) }, [pins.length])
  useEffect(() => {
    if (!enabled) return
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = parseCanvasMsg(e.data)
      if (!m) return
      if (m.t === 'canvas-selection') setWords(m.text ? m : null)
      else if (m.t === 'canvas-point-missing') setGone(m.gone)
      else if (m.t === 'canvas-point-ready') { setPin(null); setWords(null); if (live) post({ t: 'canvas-point-mode', on: true, color }); marks() } // the frame (re)loaded
      else if (!live) return
      else if (m.t === 'canvas-point') { setPin(m); setMenu(false); setList(false); setDraft(loadPins(canvasId).find((p) => p.sel === m.sel)?.note ?? ''); setState({}) }
      else if (m.t === 'canvas-point-pin') { const p = loadPins(canvasId)[m.n - 1]; if (p) post({ t: 'canvas-point-select', sel: p.sel }) }
      else if (m.t === 'canvas-point-rect') setPin((p) => (p ? { ...p, rect: m.rect } : p))
      else if (m.t === 'canvas-point-exit') off()
      else if (m.t === 'canvas-outline') setItems(m.items)
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }) // every render: the handlers read this render's state
  useEffect(() => {
    if (!live) return
    // capture + preventDefault: Esc ends point mode and does not also close the viewer (escClose skips a handled key)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); off() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [live])
  useEffect(() => { if (pin) input.current?.focus() }, [pin?.sel]) // eslint-disable-line react-hooks/exhaustive-deps

  const current = (): PointPin | null => (pin && draft.trim() ? { sel: pin.sel, tag: pin.tag, kind: pin.kind, name: pin.name, role: pin.role, text: pin.text, note: draft.trim(), version } : null)
  /** The waiting notes with the one being typed in its place; null = an eleventh. */
  const withDraft = (): PointPin[] | null => {
    const all = loadPins(canvasId), next = current()
    if (!next) return all
    const at = all.findIndex((p) => p.sel === next.sel)
    if (at >= 0) return all.map((p, i) => (i === at ? next : p))
    return all.length < MAX_PINS ? [...all, next] : null
  }
  const full = () => setState({ err: t('10 notes is the most. Send or remove one first.') })
  const add = () => {
    if (!current()) return
    const next = withDraft()
    if (!next) return full()
    savePins(canvasId, next)
    setPin(null); setDraft(''); setState({})
    post({ t: 'canvas-point-clear' })
    requestAnimationFrame(() => sendBtn.current?.focus()) // Enter again sends
  }
  const send = async () => {
    if (state.busy || state.sent) return
    const next = withDraft()
    if (!next) return full()
    if (!next.length) return
    try {
      setState({ busy: true })
      const text = next.length === 1 ? pointLine(next[0]!, title, next[0]!.note) : pinsLine(next, title)
      await api.sendPrompt(agentId, text, undefined, undefined, { kind: 'canvas', id: canvasId, version, ...pointedRef(next) })
      setState({ sent: true })
      setTimeout(() => { savePins(canvasId, []); off() }, 700)
    } catch (e) { setState({ err: errText(e) }) }
  }
  const sendKey = (e: ReactKeyboardEvent) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); void send() } }
  const press = () => { if (on) return off(); if (!onCramped?.()) setOn(true) }
  const hi = (n: number | null) => post({ t: 'canvas-point-hi', n })

  const toolbar = enabled ? (
    <>
      <Tip label={on ? t('Stop pointing (Esc)') : t('Point at part of the page to ask for a change')}>
        <Button type="button" aria-pressed={on} aria-label={t('Point at part of the page to ask for a change')} style={on ? { background: color, color: INK } : undefined} onClick={press} variant="ghost" size="sm" className="canvas-point-btn">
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
  const a = { w: area.current?.clientWidth ?? frame.current?.clientWidth ?? 800, h: area.current?.clientHeight ?? frame.current?.clientHeight ?? 600 } // ponytail: read at render; a pure resize re-places on the next frame message
  // 8px of air on every side, and narrower than the surface when the pane is: at 340px it ran edge to edge
  const popW = Math.min(POP.w, a.w - 16)
  const p0 = r ? placePopover({ ...r, x: r.x - 8, y: r.y - 8 }, { w: a.w - 16, h: a.h - 16 }, { w: popW, h: POP.h }) : null
  const pos = p0 ? { ...p0, left: p0.left + 8, top: p0.top + 8 } : null
  const who = describePoint(pin ?? { kind: 'part', name: '', tag: '' })
  const botName = bot?.name ?? 'the Bot'
  const sel = words && !on && target ? rectToSurface(words.rect, z) : null
  const count = tn(pins.length, '{n} note', '{n} notes')
  const layer = live || shown || sel ? (
    <div ref={area} className="canvas-point-layer" onKeyDown={sendKey}>
      {live && r && pin && pos && (
        <>
          <div className="canvas-point-box" aria-hidden="true" style={{ left: r.x, top: r.y, width: r.w, height: r.h, borderColor: color }} />
          <div className="canvas-point-tag" aria-hidden="true" style={{ left: r.x, top: Math.max(0, r.y - 22), background: color }}>{pin.kind}{pin.name ? ` · ${pin.name}` : ''}</div>
          <form className="canvas-point-pop" aria-label={`Ask ${botName} to change ${who}`} style={{ left: pos.left, top: pos.top, width: popW, borderColor: color }} onSubmit={(e) => { e.preventDefault(); add() }}>
            <div className="row gap">
              <BotCrewmate agent={bot ?? { id: agentId, name: 'Bot' }} mood="idle" size={20} />
              <input ref={input} className="input grow" aria-label={`Ask ${botName} to change this`} placeholder={`Ask ${botName} to change this…`} value={draft} maxLength={1000} onChange={(e) => setDraft(e.target.value)} />
              <Button type="submit" aria-label={t('Add note')} tip={t('Add as a note and keep pointing (Enter)')} disabled={!draft.trim() || state.sent} variant="ghost" size="sm" className="canvas-point-add" icon="plus" />
              <Tip label={t('Send now (Ctrl or Cmd+Enter)')}><button type="button" className="canvas-point-send" aria-label={`Send to ${botName}`} disabled={!draft.trim() || state.busy || state.sent} style={{ background: color, color: INK }} onClick={() => void send()}><Icon name={state.sent ? 'check' : 'send'} size={14} /></button></Tip>
            </div>
            <div className="canvas-point-chips">
              {state.err ? <span className="hint" role="alert">{state.err}</span> : CHIPS.map((c) => <button key={c} type="button" className="canvas-point-chip" onClick={() => { setDraft(c); input.current?.focus() }}>{c}</button>)}
            </div>
          </form>
        </>
      )}
      {shown && !pin && (
        <div className="canvas-notes">
          <div className="canvas-notes-bar">
            <Button type="button" aria-expanded={list} onClick={() => setList((v) => !v)} variant="ghost" size="sm">{count}<Icon name="chevronDown" size={11} /></Button>
            <Button ref={sendBtn} variant="ghost" size="sm" className="canvas-notes-send" style={{ background: color, color: INK }} disabled={state.busy || state.sent} onClick={(e) => { if (e.detail === 0 || e.detail === 1) void send() }} onKeyDown={(e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }}><Icon name={state.sent ? 'check' : 'send'} size={13} />{t('Send')}</Button>
          </div>
          {state.err && <div className="hint canvas-notes-err" role="alert">{state.err}</div>}
          {list && (
            <ul className="canvas-notes-list" aria-label={t('Notes to send')}>
              {pins.map((p, i) => (
                <li key={p.sel} onPointerEnter={() => hi(i + 1)} onPointerLeave={() => hi(null)} onFocus={() => hi(i + 1)} onBlur={() => hi(null)}>
                  <span className="canvas-notes-n tnum" style={{ background: color, color: INK }} aria-hidden="true">{i + 1}</span>
                  <Button variant="ghost" size="sm" className="canvas-notes-item" onClick={() => { setList(false); setOn(true); post({ t: 'canvas-point-mode', on: true, color }); post({ t: 'canvas-point-select', sel: p.sel }) }} disabled={gone.includes(i + 1)}>
                    <span className="canvas-notes-what">{describePoint(p)}{gone.includes(i + 1) && <em>{t('no longer there')}</em>}</span>
                    <span>{p.note}</span>
                  </Button>
                  <Button type="button" aria-label={t('Remove note {n}', { n: i + 1 })} onClick={() => { hi(null); savePins(canvasId, pins.filter((_, k) => k !== i)) }} variant="ghost" size="sm" className="icon"><Icon name="x" size={13} /></Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {sel && words && target && (
        <Button variant="ghost" size="sm" className="sel-ask canvas-sel-ask" style={{ background: color, left: Math.max(8, Math.min(sel.x + sel.w / 2, a.w - 8)), top: sel.y >= 40 ? sel.y - 34 : Math.min(sel.y + sel.h + 6, a.h - 36) }} onMouseDown={(e) => e.preventDefault()} onClick={() => { target.ask(words.text); setWords(null) }}>{t('Ask {name} about this', { name: target.bot.name })}</Button>
      )}
    </div>
  ) : null
  return { toolbar, layer }
}
