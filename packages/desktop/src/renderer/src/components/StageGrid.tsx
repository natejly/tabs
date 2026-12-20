import { useState } from 'react'
import { withMotion } from '../lib/motion'
import { stageDispatch, stageGet } from '../lib/stage'
import { MAX_PANES, canSplit, dropEdgesFor, paneShare, planDrop, rects, type Edge, type GridSizes, type PaneRect, type SplitGroup } from '../lib/splitGrid'
import { BS_MIME } from './BrowserStrip'
import { t } from '../../../shared/i18n'

/** A split pane never gets narrower (or, stacked, shorter) than this. */
export const PANE_MIN = 340, PANE_MIN_STACKED = 140
const STEP = 0.02
const pc = (n: number) => `${n * 100}%`

/**
 * The dividers of a grid, in the Stage body: one vertical between two columns (full height), a horizontal one across a lone stacked pair, and one horizontal divider per column that holds two panes.
 * Drag (pointer capture), arrow keys, double-click for 50/50. They write `half` and `rows` (stage.ts); pane minimums are enforced here (paneShare).
 */
export function GridDividers({ grid, sizes, bodyW, bodyH }: { grid: SplitGroup; sizes: GridSizes; bodyW: number; bodyH: number }) {
  const r = rects(grid, sizes)
  const col = (c: number) => grid.cols.slice(0, c).reduce((a, b) => a + b, 0) // index of column c's first pane
  const rows: [number, number] = [sizes.y[0], sizes.y[1]]
  const setRows = (c: number, v: number) => stageDispatch({ t: 'rows', y: c === 0 ? [v, stageGet().rows[1]] : [stageGet().rows[0], v] })
  const setX = (v: number) => stageDispatch({ t: 'half', half: paneShare(v, bodyW, PANE_MIN) })
  const setY = (c: number, v: number) => (grid.cols.length === 1 ? stageDispatch({ t: 'half', half: paneShare(v, bodyH, PANE_MIN_STACKED) }) : setRows(c, paneShare(v, bodyH, PANE_MIN_STACKED)))
  const drag = (apply: (fx: number, fy: number) => void) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget, b = el.parentElement!.getBoundingClientRect()
    el.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => apply((m.clientX - b.left) / b.width, (m.clientY - b.top) / b.height)
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  const key = (cur: number, minus: string, plus: string, set: (v: number) => void) => (e: React.KeyboardEvent) => {
    const d = e.key === minus ? -STEP : e.key === plus ? STEP : 0
    if (d) { e.preventDefault(); set(cur + d) }
  }
  const out: React.ReactNode[] = []
  if (grid.cols.length === 2) {
    const x = r[0]!.width
    out.push(<div key="x" className="stage-divider stage-half" data-divider="col" role="separator" aria-orientation="vertical" aria-label={t('Resize columns')} aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(x * 100)} tabIndex={0}
      style={{ left: pc(x) }} onPointerDown={drag((fx) => setX(fx))} onKeyDown={key(x, 'ArrowLeft', 'ArrowRight', setX)} onDoubleClick={() => setX(0.5)} />)
  }
  grid.cols.forEach((n, c) => {
    if (n !== 2) return
    const top = r[col(c)]!, y = top.height
    const stackedOnly = grid.cols.length === 1
    const set = (v: number) => setY(c, v)
    out.push(<div key={`y${c}`} className={`stage-divider row${stackedOnly ? ' stage-half' : ''}`} data-divider={stackedOnly ? 'row' : `row-${c}`} role="separator" aria-orientation="horizontal" aria-label={stackedOnly ? t('Resize rows') : `Resize ${c === 0 ? 'left' : 'right'} column rows`} aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round((stackedOnly ? sizes.y[0] : rows[c]!) * 100)} tabIndex={0}
      style={{ left: pc(top.left), width: pc(top.width), top: pc(y) }} onPointerDown={drag((_, fy) => set(fy))} onKeyDown={key(y, 'ArrowUp', 'ArrowDown', set)} onDoubleClick={() => set(0.5)} />)
  })
  return <>{out}</>
}

const LABEL: Record<Edge, string> = { left: 'Split left', right: 'Split right', top: 'Split above', bottom: 'Split below' }
/** Each zone is a diagonal quarter of its pane (clip-path hit-tests), so the zones never overlap. */
const CLIP: Record<Edge, string> = { left: 'polygon(0 0, 50% 50%, 0 100%)', right: 'polygon(100% 0, 50% 50%, 100% 100%)', top: 'polygon(0 0, 100% 0, 50% 50%)', bottom: 'polygon(0 100%, 100% 100%, 50% 50%)' }
const box = (r: PaneRect) => ({ left: pc(r.left), top: pc(r.top), width: pc(r.width), height: pc(r.height) })

/**
 * While a tab chip is dragged: every pane gets left/right/top/bottom drop zones (only the edges that would work) and the empty pane takes the tab itself.
 * The region the new pane would fill is outlined, labelled. Dropping a tab on a pane that already shows it adds an EMPTY pane there (the picker); a tab of the grid dropped on another pane's edge moves.
 * Fixed to the body's rect and above the Bot-page layer, which would otherwise swallow the drag.
 */
export function SplitDrop({ target, group, panes, paneRects, current, dragId }: { target: React.RefObject<HTMLDivElement | null>; group: SplitGroup | null; /** Pane ids as shown (null: the empty pane). */ panes: (string | null)[]; paneRects: PaneRect[]; current: string; dragId: string | null }) {
  const [over, setOver] = useState<{ pane: number; edge: Edge | 'fill' } | null>(null)
  const r = target.current?.getBoundingClientRect()
  if (!r) return null
  const lone = panes.length < 2
  const ids = lone ? [current] : panes
  const rs = lone ? [{ left: 0, top: 0, width: 1, height: 1 }] : paneRects
  const g = lone ? null : group
  const full = !canSplit(g) && !(dragId && g?.ids.includes(dragId))
  const drop = (e: React.DragEvent, pane: number, edge: Edge | 'fill') => {
    const id = e.dataTransfer.getData(BS_MIME)
    e.preventDefault(); setOver(null)
    if (!id) return
    withMotion(() => {
      if (edge === 'fill') { stageDispatch({ t: 'fillPane', index: pane, id }); return }
      const anchor = ids[pane]!
      stageDispatch(id === anchor ? { t: 'split', with: anchor, edge } : { t: 'split', id, with: anchor, edge })
    })
  }
  const accept = (e: React.DragEvent, pane: number, edge: Edge | 'fill') => { if (e.dataTransfer.types.includes(BS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver((o) => (o && o.pane === pane && o.edge === edge ? o : { pane, edge })) } }
  const leave = (pane: number, edge: Edge | 'fill') => setOver((o) => (o && o.pane === pane && o.edge === edge ? null : o))
  const plan = over && over.edge !== 'fill' ? planDrop(g, ids[over.pane]!, dragId, over.edge) : null
  const hint = over?.edge === 'fill' ? rs[over.pane] : plan?.region
  const own = !!over && over.edge !== 'fill' && ids[over.pane] === dragId
  const nowhere = !ids.includes(null) && ids.every((id) => dropEdgesFor(g, id!, dragId).length === 0)
  return (
    <div className="split-drop" data-testid="split-drop" style={{ left: r.left, top: r.top, width: r.width, height: r.height }}>
      {ids.map((id, i) => id === null
        ? <div key={`p${i}`} className="split-pane" style={box(rs[i]!)}>
            <div className="split-zone fill" data-pane={i} data-testid="split-zone-fill" onDragOver={(e) => accept(e, i, 'fill')} onDragLeave={() => leave(i, 'fill')} onDrop={(e) => drop(e, i, 'fill')} />
          </div>
        : <div key={`p${i}`} className="split-pane" style={box(rs[i]!)}>
            {dropEdgesFor(g, id, dragId).map((edge) => (
              <div key={edge} className="split-zone" data-edge={edge} data-pane={i} data-over={over?.pane === i && over.edge === edge || undefined} data-testid={`split-zone-${edge}`} style={{ clipPath: CLIP[edge] }}
                onDragOver={(e) => accept(e, i, edge)} onDragLeave={() => leave(i, edge)} onDrop={(e) => drop(e, i, edge)} />
            ))}
          </div>)}
      {hint && <div className="split-hint" data-testid="split-hint" data-edge={over!.edge} style={box(hint)}>
        <span className="split-zone-label">{over!.edge === 'fill' ? t('Open here') : own ? `${LABEL[over!.edge]}, then pick a tab` : LABEL[over!.edge]}</span>
      </div>}
      {full && nowhere && <div className="split-max" role="status" data-testid="split-max">{t('Up to {MAX_PANES} panes', { MAX_PANES })}</div>}
    </div>
  )
}
