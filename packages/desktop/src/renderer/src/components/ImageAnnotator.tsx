import { useEffect, useMemo, useRef, useState } from 'react'
import type { ImageInput } from '@boathouse/protocol'
import { type Mark, type MarkColor, type Pt, MARK_COLORS, MARK_HEX, markWidth, paintMarks, textSize } from '../../../shared/imageMarks'
import { Button, Dialog, SegmentedControl, Tooltip } from '../ui'
import { prepareImage } from '../lib/image'
import { WHITE } from '../lib/artColors'
import { t } from '../../../shared/i18n'

type Tool = 'pen' | 'arrow' | 'text'
const TOOLS = [{ value: 'pen', get label() { return t('Draw') }, icon: 'edit', tip: 'Draw (D)' }, { value: 'arrow', get label() { return t('Arrow') }, icon: 'arrowRight', tip: 'Arrow (A)' }, { value: 'text', get label() { return t('Text') }, icon: 'textT', tip: 'Text (T)' }] as const
const KEYS: Record<string, Tool> = { d: 'pen', a: 'arrow', t: 'text' }

/** The picture with the marks painted on, as a send-ready attachment (same size caps as any pasted image). */
export async function flatten(img: HTMLImageElement, marks: Mark[], type: string): Promise<ImageInput> {
  const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight)
  const g = c.getContext('2d')!
  g.drawImage(img, 0, 0)
  paintMarks(g, marks)
  const png = type === 'image/png' || type === 'image/webp' || type === 'image/gif'
  const blob = await c.convertToBlob(png ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.92 })
  return prepareImage(new File([blob], 'annotated', { type: blob.type }))
}

/** Draw on a picture before it is sent: freehand, arrows and text labels in the theme colour, red, orange, green, white or black. D, A and T pick the tool, Cmd+Z undoes. */
export function ImageAnnotator({ src, mediaType, onDone, onCancel }: { src: string; mediaType: string; onDone(image: ImageInput): void; onCancel(): void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [marks, setMarks] = useState<Mark[]>([])
  const [live, setLive] = useState<Mark | null>(null)
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState<MarkColor>('red')
  const [label, setLabel] = useState<{ x: number; y: number; s: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const ink = useMemo(() => (color === 'theme' ? getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || WHITE : MARK_HEX[color]), [color])
  useEffect(() => { const i = new Image(); i.onload = () => setImg(i); i.onerror = () => setErr('This picture could not be opened.'); i.src = src }, [src])
  useEffect(() => {
    const c = canvas.current, g = c?.getContext('2d')
    if (!c || !g || !img) return
    c.width = img.naturalWidth; c.height = img.naturalHeight
    g.drawImage(img, 0, 0)
    paintMarks(g, live ? [...marks, live] : marks)
  }, [img, marks, live])
  const at = (e: React.PointerEvent): Pt => {
    const r = canvas.current!.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * img!.naturalWidth, ((e.clientY - r.top) / r.height) * img!.naturalHeight]
  }
  const commitLabel = () => { if (label?.s.trim()) setMarks((m) => [...m, { k: 'text', c: ink, x: label.x, y: label.y, s: label.s.trim(), size: textSize(img!.naturalWidth) }]); setLabel(null) }
  const down = (e: React.PointerEvent) => {
    if (!img || e.button !== 0) return
    if (label) commitLabel()
    const p = at(e), w = markWidth(img.naturalWidth)
    if (tool === 'text') { e.preventDefault(); setLabel({ x: p[0], y: p[1], s: '' }); return }
    e.currentTarget.setPointerCapture(e.pointerId)
    setLive(tool === 'pen' ? { k: 'pen', c: ink, w, p: [p] } : { k: 'arrow', c: ink, w, a: p, b: p })
  }
  const move = (e: React.PointerEvent) => {
    if (!live) return
    const p = at(e)
    setLive(live.k === 'pen' ? { ...live, p: [...live.p, p] } : live.k === 'arrow' ? { ...live, b: p } : live)
  }
  const up = () => { if (live) { setMarks((m) => [...m, live]); setLive(null) } }
  const done = async () => {
    if (!img) return
    setBusy(true)
    try { onDone(await flatten(img, marks, mediaType)) } catch { setErr('The marked picture could not be saved.'); setBusy(false) }
  }
  const typing = (e: React.KeyboardEvent) => (e.target as HTMLElement).tagName === 'INPUT'
  const key = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing(e)) { e.preventDefault(); setMarks((m) => m.slice(0, -1)); return }
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return
    const t = KEYS[e.key.toLowerCase()]
    if (t) { e.preventDefault(); setTool(t) }
  }
  const r = canvas.current?.getBoundingClientRect()
  const labelX = label && r && img ? (label.x / img.naturalWidth) * r.width + canvas.current!.offsetLeft : 0
  return (
    <Dialog title={t('Draw on picture')} size="lg" className="img-annot" onClose={onCancel} onKeyDown={key}
      footer={<>{err && <span className="error-text" role="alert">{err}</span>}<Button variant="ghost" onClick={onCancel}>{t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!img} onClick={() => void done()}>{t('Done')}</Button></>}>
      <div className="img-annot-bar">
        <SegmentedControl label={t('Tool')} value={tool} options={[...TOOLS]} onChange={setTool} />
        <div className="img-annot-colors" role="radiogroup" aria-label={t('Colour')}>
          {MARK_COLORS.map((c) => (
            <Tooltip key={c} label={c === 'theme' ? t('Theme') : c[0]!.toUpperCase() + c.slice(1)}>
              <Button variant="ghost" role="radio" aria-checked={color === c} aria-label={c} className={`img-annot-swatch${color === c ? ' on' : ''}`} style={{ background: c === 'theme' ? 'var(--accent)' : MARK_HEX[c] }} onClick={() => setColor(c)} />
            </Tooltip>
          ))}
        </div>
        <Button size="sm" variant="ghost" icon="undo" disabled={!marks.length} aria-label={t('Undo')} onClick={() => setMarks((m) => m.slice(0, -1))} />
        <Button size="sm" variant="ghost" icon="trash" disabled={!marks.length} aria-label={t('Clear marks')} onClick={() => setMarks([])} />
      </div>
      <div className="img-annot-stage">
        <canvas ref={canvas} className="img-annot-canvas" data-testid="img-annot-canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        {label && r && img && (
          <input className="img-annot-label" autoFocus aria-label={t('Label text')} value={label.s} style={{ left: `min(${labelX}px, 100% - 120px)`, maxWidth: `calc(100% - ${labelX}px)`, top: (label.y / img.naturalHeight) * r.height + canvas.current!.offsetTop, color: ink }}
            onChange={(e) => setLabel({ ...label, s: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitLabel() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setLabel(null) } }} onBlur={commitLabel} />
        )}
      </div>
    </Dialog>
  )
}
