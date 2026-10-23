import { useEffect, useMemo, useRef, useState } from 'react'
import { api, errText, type Grid } from '../../api'
import { rowsHeight, visibleRows } from '../../lib/sheet'
import { Skeleton } from '../../ui'

const ROW_H = 24
const NUM = /^-?[\d,]*\.?\d+%?$/

/** Values-only grid from the server. Rows are virtualized by hand (fixed height, absolute window), so 50k rows scroll smoothly. */
export default function SheetView({ gridPath, sheets }: { gridPath: string; sheets?: string[] }) {
  const [sheet, setSheet] = useState<string | undefined>(sheets?.[0])
  const [grid, setGrid] = useState<Grid | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [top, setTop] = useState(0)
  const [h, setH] = useState(400)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let dead = false
    setGrid(null); setErr(null); setTop(0)
    box.current?.scrollTo(0, 0)
    api.grid(gridPath, sheet).then((g) => { if (!dead) { setGrid(g); setSheet((s) => s ?? g.sheets[0]) } }).catch((e) => { if (!dead) setErr(errText(e)) })
    return () => { dead = true }
  }, [gridPath, sheet])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setH(el.clientHeight))
    ro.observe(el)
    setH(el.clientHeight)
    return () => ro.disconnect()
  }, [grid])

  const cols = useMemo(() => {
    const rows = grid?.rows ?? []
    const n = Math.max(1, ...rows.slice(0, 200).map((r) => r.length))
    return Array.from({ length: n }, (_, c) => Math.min(40, Math.max(6, ...rows.slice(0, 60).map((r) => (r[c] ?? '').length))))
  }, [grid])
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  if (!grid) return <Skeleton lines={6} />

  const [head = [], ...rows] = grid.rows
  const { start, end } = visibleRows({ scrollTop: top, height: h, rowH: ROW_H, total: rows.length })
  const template = `4.5rem ${cols.map((w) => `${w + 2}ch`).join(' ')}`
  const cell = (v: string | undefined, c: number) => <span key={c} className={`sheet-cell${NUM.test(v ?? '') ? ' num' : ''}`} title={v}>{v}</span>
  return (
    <div className="sheet-view">
      {grid.truncated && <div className="sheet-banner hint" role="status">Showing first 50,000 rows</div>}
      <div ref={box} className="sheet-scroll" onScroll={(e) => setTop(e.currentTarget.scrollTop)} role="table" aria-label={sheet ?? 'Spreadsheet'}>
        <div className="sheet-inner" style={{ ['--cols' as string]: template }}>
          <div className="sheet-row sheet-head" role="row">
            <span className="sheet-cell sheet-gutter" />
            {cols.map((_, c) => cell(head[c], c))}
          </div>
          <div style={{ height: rowsHeight(rows.length, ROW_H), position: 'relative' }}>
            <div style={{ position: 'absolute', top: start * ROW_H, left: 0, right: 0 }}>
              {rows.slice(start, end).map((r, i) => (
                <div className="sheet-row" role="row" key={start + i}>
                  <span className="sheet-cell sheet-gutter num">{start + i + 1}</span>
                  {cols.map((_, c) => cell(r[c], c))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      {grid.sheets.length > 1 && (
        <div className="sheet-tabs" role="tablist" aria-label="Sheets">
          {grid.sheets.map((s) => (
            <button key={s} role="tab" aria-selected={s === sheet} className={s === sheet ? 'on' : ''} onClick={() => setSheet(s)}>{s}</button>
          ))}
        </div>
      )}
    </div>
  )
}
