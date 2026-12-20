import { useEffect, useRef, useState } from 'react'
import type { ImageInput } from '@boathouse/protocol'
import type { PickBox, PickedElement } from '../../../shared/pickElement'
import { ANNOTATE_MAX, annotationEmpty, cropOf, eraseAt, strokeBox, type Annotation, type Pt } from '../../../shared/annotate'
import { dictateShortcut, getDictation, insertAt } from '../lib/dictation'
import { emit, on } from '../lib/bus'
import type { StyleChange } from '../../../shared/styleTweak'
import { Button, SegmentedControl } from '../ui'
import { hasOpenLayer } from '../ui/hooks'
import { DictateButton, DictateStatus, useDictationOn } from './DictateButton'
import { StyleTweakPanel } from './StyleTweakPanel'
import { t } from '../../../shared/i18n'

/**
 * "Point at" on an owner Browser tab: a transparent layer over the page that catches the owner's pointer, so the page never receives the picking click (no page handler, no navigation,
 * no button press) and gets no node, style or listener. Hover and click go to main (main/web.ts `webPick`), which reads the element under the point in an isolated world and bounds it.
 * Only a trusted (real) pointer event counts, and a Bot's relay input never passes this layer. Esc, the toolbar button, navigation or switching tab cancel (WebTab unmounts it).
 *
 * Annotate (P62): a click still attaches that one element at once. The tool bar (keys V R D E) turns it into an annotation: Shift-click or the Select tool adds elements, Region drags a rectangle,
 * Draw is freehand, Erase removes a mark, and a comment goes with it (typed, or dictated with the mic or the dictation shortcut, P91). Style opens a panel that edits the picked elements live on the page
 * and sends each change as property, previous value and new value; Cancel puts the page back. Enter or Attach sends the lot to the composer with a cropped screenshot that shows the marks; the page sees none of it.
 */
export interface Annotated { element?: PickedElement; annotation: Annotation; shot?: ImageInput; /** Cmd/Ctrl+Enter: send the message once it is attached. */ send?: boolean }
type Tool = 'select' | 'region' | 'draw' | 'erase'
const TOOLS: { value: Tool; label: string; tip: string }[] = [
  { value: 'select', get label() { return t('Select') }, tip: 'Select elements (V)' }, { value: 'region', get label() { return t('Region') }, tip: 'Drag a region (R)' },
  { value: 'draw', get label() { return t('Draw') }, tip: 'Draw freehand (D)' }, { value: 'erase', get label() { return t('Erase') }, tip: 'Erase a mark (E)' },
]
const KEYS: Record<string, Tool> = { v: 'select', r: 'region', d: 'draw', e: 'erase' }
const ERASE_R = 10
const NOTE_TARGET = 'pick-note'

export function PickOverlay({ guestId, onPick, onAnnotate, onCancel }: { guestId: number; onPick(e: PickedElement): void; onAnnotate(a: Annotated): void; onCancel(): void }) {
  const box = useRef<HTMLDivElement>(null)
  const at = useRef<{ x: number; y: number } | null>(null)
  const busy = useRef(false)
  const dead = useRef(false)
  const zoom = useRef(1)
  const [hit, setHit] = useState<{ tag: string; x: number; y: number; w: number; h: number } | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [multi, setMulti] = useState(false) // false: a click attaches that one element straight away
  const [targets, setTargets] = useState<{ el: PickedElement; d: PickBox }[]>([])
  const [regions, setRegions] = useState<PickBox[]>([])
  const [strokes, setStrokes] = useState<Pt[][]>([])
  const [draft, setDraft] = useState<{ a: Pt; pts: Pt[] } | null>(null)
  const [note, setNote] = useState('')
  const [working, setWorking] = useState(false)
  const [styleOn, setStyleOn] = useState(false)
  const [styles, setStyles] = useState<StyleChange[]>([])
  const sent = useRef(false)
  const edited = useRef(false)
  const noteBox = useRef<HTMLInputElement>(null)
  const dictOn = useDictationOn()
  const mac = /Mac/.test(navigator.platform)
  const look = () => {
    const p = at.current
    if (!p || busy.current || dead.current) return
    busy.current = true
    void window.desktop.web?.pick(guestId, p.x, p.y, false).then((r) => {
      busy.current = false
      if (dead.current) return
      if (r.ok && r.hover) { const z = r.zoom, b = r.hover.box; zoom.current = z; setHit({ tag: r.hover.tag, x: b.x * z, y: b.y * z, w: b.w * z, h: b.h * z }) } else setHit(null)
      const q = at.current; if (q && (q.x !== p.x || q.y !== p.y)) look()
    }, () => { busy.current = false })
  }
  const rel = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const choose = (t: Tool) => { setTool(t); setMulti(true); if (t !== 'select') { setHit(null); at.current = null } }
  const marked = targets.length > 0 || regions.length > 0 || strokes.length > 0 || note.trim() !== '' || styles.length > 0
  const attach = async (sendNow = false) => {
    if (!marked || working) return
    setWorking(true)
    const z = zoom.current || 1, pg = (b: PickBox): PickBox => ({ x: b.x / z, y: b.y / z, w: b.w / z, h: b.h / z })
    const ann: Annotation = { note: note.trim().slice(0, ANNOTATE_MAX.note), regions: regions.slice(0, ANNOTATE_MAX.regions).map(pg), marks: strokes.slice(0, ANNOTATE_MAX.marks).map((s) => pg(strokeBox(s))), more: targets.slice(1, 1 + ANNOTATE_MAX.more).map((t) => t.el), ...(styles.length ? { styles } : {}) }
    const r = box.current!.getBoundingClientRect()
    const crop = cropOf([...targets.map((t) => t.d), ...regions, ...strokes.map(strokeBox)], 16, r.width, r.height)
    const shot = crop ? await makeShot(guestId, crop, targets.map((t) => t.d), regions, strokes, getComputedStyle(box.current!).getPropertyValue('--info').trim() || 'red') : undefined
    if (dead.current) return
    const element = targets[0]?.el
    if (!element && annotationEmpty(ann)) { setWorking(false); return }
    sent.current = true // the page keeps the edits it was shown; only Cancel puts it back
    onAnnotate({ ...(element ? { element } : {}), annotation: ann, ...(shot ? { shot } : {}), ...(sendNow ? { send: true } : {}) })
  }
  edited.current = styles.length > 0
  const latest = useRef({ attach, choose })
  latest.current = { attach, choose }
  useEffect(() => {
    dead.current = false
    box.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (!e.isTrusted) return
      if (e.key === 'Escape' && getDictation().target === NOTE_TARGET) { e.preventDefault(); e.stopPropagation(); emit('dictate-cancel', NOTE_TARGET); return }
      if (e.key === 'Escape' && hasOpenLayer()) return // a select's list closes first
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); return }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); void latest.current.attach(true); return } // attach and send, as T3's annotate mode does
      if ((e.target instanceof Element && e.target.closest('input, .style-panel')) || e.metaKey || e.ctrlKey || e.altKey) return
      const t = KEYS[e.key.toLowerCase()]
      if (t) { e.preventDefault(); e.stopPropagation(); latest.current.choose(t) } else if (e.key === 'Enter') { e.preventDefault(); void latest.current.attach() }
    }
    document.addEventListener('keydown', key, true)
    return () => { dead.current = true; document.removeEventListener('keydown', key, true); if (edited.current && !sent.current) void window.desktop.web?.style(guestId, 'revert') }
  }, [onCancel]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => on('dictate-insert', (d) => {
    const r = d as { agentId: string; text: string }
    if (r.agentId !== NOTE_TARGET) return
    const el = noteBox.current
    setNote((cur) => insertAt(cur, el?.selectionStart ?? null, el?.selectionEnd ?? null, r.text).value.slice(0, ANNOTATE_MAX.note))
    el?.focus()
  }), [])
  const erase = (p: { x: number; y: number }) => { const n = eraseAt(strokes, regions, p.x, p.y, ERASE_R); if (n.strokes.length !== strokes.length) setStrokes(n.strokes); if (n.regions.length !== regions.length) setRegions(n.regions) }
  const rectOf = (a: Pt, b: Pt): PickBox => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) })
  return (
    <div ref={box} className="pick-layer" tabIndex={-1} role="application" aria-label={t('Pick an element on the page, or mark it up. Press Escape to cancel.')} data-tool={tool}
      onPointerDown={(e) => {
        if (!e.isTrusted || e.button !== 0 || tool === 'select') return
        const p = rel(e); e.currentTarget.setPointerCapture(e.pointerId)
        if (tool === 'erase') erase(p); else setDraft({ a: [p.x, p.y], pts: [[p.x, p.y]] })
      }}
      onPointerMove={(e) => {
        if (document.activeElement !== box.current && document.activeElement?.tagName !== 'INPUT') box.current?.focus()
        const p = rel(e)
        if (tool === 'erase') { if (e.buttons & 1) erase(p); return }
        if (tool !== 'select') { setDraft((d) => (d ? { ...d, pts: tool === 'draw' ? [...d.pts, [p.x, p.y]] : [d.a, [p.x, p.y]] } : d)); return }
        at.current = p; look()
      }}
      onPointerUp={() => {
        if (!draft) return
        if (tool === 'region') { const b = rectOf(draft.pts[0], draft.pts[draft.pts.length - 1]); if (b.w >= 6 && b.h >= 6) setRegions((c) => [...c, b]) } else if (draft.pts.length > 2) setStrokes((c) => [...c, draft.pts])
        setDraft(null)
      }}
      onPointerLeave={() => { at.current = null; setHit(null) }}
      onWheel={(e) => { const p = rel(e); window.desktop.web?.pickWheel(guestId, p.x, p.y, e.deltaX, e.deltaY); setTimeout(look, 120) }}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (!e.isTrusted || tool !== 'select') return
        const p = rel(e), add = multi || e.shiftKey
        void window.desktop.web?.pick(guestId, p.x, p.y, true).then((r) => {
          if (dead.current || !r.ok || !r.element) return
          const el = r.element
          if (!add) { onPick(el); return }
          const b = el.box, z = r.zoom; zoom.current = z; setMulti(true)
          setTargets((c) => (c.some((t) => t.el.selector === el.selector) ? c : [...c, { el, d: { x: b.x * z, y: b.y * z, w: b.w * z, h: b.h * z } }]))
        })
      }}>
      {hit && tool === 'select' && <div className={`pick-hit${hit.y < 18 || /^(body|html)$/i.test(hit.tag) ? ' low' : ''}`} style={{ left: hit.x, top: hit.y, width: hit.w, height: hit.h }}><span className="pick-tag">{/^(body|html)$/i.test(hit.tag) ? t('whole page') : hit.tag}</span></div>}
      {targets.map((t, i) => <div key={t.el.selector} className="pick-hit set" style={{ left: t.d.x, top: t.d.y, width: t.d.w, height: t.d.h }}><span className="pick-tag">{i + 1}</span></div>)}
      <svg className="pick-ink" aria-hidden="true">
        {regions.map((b, i) => <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} />)}
        {strokes.map((s, i) => <polyline key={i} points={s.map((p) => p.join(',')).join(' ')} />)}
        {draft && (tool === 'region' ? (() => { const b = rectOf(draft.pts[0], draft.pts[draft.pts.length - 1]); return <rect x={b.x} y={b.y} width={b.w} height={b.h} /> })() : <polyline points={draft.pts.map((p) => p.join(',')).join(' ')} />)}
      </svg>
      <div className="pick-bar g-panel" role="toolbar" aria-label={t('Annotate')} onPointerDown={(e) => e.stopPropagation()} onPointerMove={(e) => { e.stopPropagation(); at.current = null; setHit(null) }} onClick={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
        <SegmentedControl label={t('Annotation tool')} value={tool} options={TOOLS.map((t) => ({ value: t.value, label: t.label, tip: t.tip }))} onChange={choose} />
        {multi
          ? <input ref={noteBox} data-dictate className="input pick-note" value={note} maxLength={ANNOTATE_MAX.note} placeholder={t('Add a comment')} aria-label={t('Comment')} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { const dk = dictOn ? dictateShortcut(e, mac, getDictation().target === NOTE_TARGET) : null; if (dk) { e.preventDefault(); e.stopPropagation(); emit(dk === 'toggle' ? 'dictate-toggle' : 'dictate-cancel', NOTE_TARGET); return } if (e.key === 'Enter') { e.preventDefault(); void attach() } }} />
          : <span className="hint">{t('Click an element to attach it. Shift-click to add more.')}</span>}
        {multi && dictOn && <DictateButton target={NOTE_TARGET} />}
        {multi && targets.length > 0 && <Button variant="ghost" size="sm" icon="edit" aria-pressed={styleOn} onClick={() => setStyleOn((v) => !v)}>{t('Style')}</Button>}
        {multi && <Button variant="primary" size="sm" disabled={!marked} loading={working} onClick={() => void attach()}>{t('Attach')}</Button>}
        <Button variant="ghost" size="sm" onClick={onCancel}>{t('Cancel')}</Button>
        {multi && dictOn && <DictateStatus target={NOTE_TARGET} />}
        {styleOn && targets.length > 0 && <StyleTweakPanel guestId={guestId} targets={targets.map((t, i) => ({ selector: t.el.selector, label: `${i + 1}. ${t.el.tag}` }))} changes={styles} onChanges={setStyles} />}
      </div>
    </div>
  )
}

/** The cropped page picture with the marks painted on it (the layer's own marks never reach the page, so main's picture has none). */
async function makeShot(guestId: number, crop: PickBox, boxes: PickBox[], regions: PickBox[], strokes: Pt[][], color: string): Promise<ImageInput | undefined> {
  try {
    const r = await window.desktop.web?.shot(guestId, crop.x, crop.y, crop.w, crop.h)
    if (!r?.ok) return undefined
    const img = new Image(); img.src = `data:image/png;base64,${r.png}`; await img.decode()
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const g = c.getContext('2d'); if (!g) return undefined
    g.drawImage(img, 0, 0)
    g.scale(img.width / crop.w, img.height / crop.h); g.translate(-crop.x, -crop.y)
    g.strokeStyle = color; g.lineWidth = 3; g.lineJoin = 'round'; g.lineCap = 'round'
    for (const b of [...boxes, ...regions]) g.strokeRect(b.x, b.y, b.w, b.h)
    for (const s of strokes) { g.beginPath(); s.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke() }
    return { mediaType: 'image/jpeg', dataBase64: c.toDataURL('image/jpeg', 0.85).split(',')[1] }
  } catch { return undefined }
}
