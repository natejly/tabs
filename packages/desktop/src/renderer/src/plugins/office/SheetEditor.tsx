import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent } from 'react'
import * as XLSX from 'xlsx'
import { errText } from '../../api'
import { ViewerError } from '../../components/viewer/ViewerStates'
import { askConfirm, Button, ContextMenu, Skeleton, type MenuItem } from '../../ui'
import { addSheet, buildXlsx, cellAt, deleteCols, deleteRows, deleteSheet, insertCols, insertRows, openModel, rawText, renameSheet, REWRITE_NOTE, setCell, shown, sheetDims, validSheetName, type Model } from './sheetModel'
import { key } from './sheetFormula'
import type { Look } from './sheetStyles'
import type { OfficeProps } from './types'

const HEAD_H = 24, ROW_H = 22, COL_W = 72, MIN_ROWS = 50, MIN_COLS = 26
const colName = (c: number) => XLSX.utils.encode_col(c)
const addr = (r: number, c: number) => XLSX.utils.encode_cell({ r, c })
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
/** First index i in [lo, hi) with pos[i + 1] > x (pos is a prefix-sum array). */
function firstAfter(pos: Float64Array, x: number, lo: number, hi: number): number {
  let a = lo, b = hi
  while (a < b) { const m = (a + b) >> 1; if (pos[m + 1]! > x) b = m; else a = m + 1 }
  return a
}

/** A file's own near-black or near-white text would vanish on the other theme: those fall back to the theme ink. */
function ink(l: Look | undefined): string | undefined {
  if (!l?.color) return l?.fill ? '#1a1a1a' : undefined
  if (l.fill) return l.color
  const n = parseInt(l.color.slice(1), 16), lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return lum < 0.15 || lum > 0.85 ? undefined : l.color
}

interface Sel { r: number; c: number }
interface Editing { r: number; c: number; text: string; where: 'cell' | 'bar' }

export default function SheetEditor({ name, load, editable, session }: OfficeProps) {
  const [model, setModel] = useState<Model | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [, setTick] = useState(0)
  const [active, setActive] = useState('')
  const [sel, setSel] = useState<Sel>({ r: 0, c: 0 })
  const [selKind, setSelKind] = useState<'row' | 'col' | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [scroll, setScroll] = useState({ x: 0, y: 0 })
  const [view, setView] = useState({ w: 600, h: 400 })
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [renaming, setRenaming] = useState<{ from: string; text: string; err?: string } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const noted = useRef(false)
  const raf = useRef(0)

  useEffect(() => {
    let dead = false
    setModel(null); setErr(null)
    void (async () => {
      try {
        const m = await openModel(new Uint8Array(await load()), name)
        if (dead) return
        setModel(m)
        setActive(m.sheets.find((s) => !s.hidden)?.name ?? m.sheets[0]?.name ?? '')
        session.clean()
      } catch (e) { if (!dead) setErr(errText(e)) }
    })()
    return () => { dead = true }
  }, [load, name]) // eslint-disable-line react-hooks/exhaustive-deps

  const canEdit = editable && !!model?.editable
  const ws = model?.wb.Sheets[active]
  const sm = model?.sheets.find((s) => s.name === active)
  const dims = sheetDims(ws)
  const rows = Math.min(1_048_576, Math.max(dims.rows + 1, MIN_ROWS)), cols = Math.min(16_384, Math.max(dims.cols + 1, MIN_COLS))
  const fr = Math.min(sm?.frozen?.rows ?? 0, rows - 1), fc = Math.min(sm?.frozen?.cols ?? 0, cols - 1)
  const gutW = 16 + 8 * String(rows).length

  // Prefix sums of column widths and row heights (rows keep one height past 200k so a huge sheet costs no memory).
  const geo = useMemo(() => {
    const colX = new Float64Array(cols + 1), rowY = new Float64Array(rows + 1)
    const cw = ws?.['!cols'] as XLSX.ColInfo[] | undefined, rh = ws?.['!rows'] as XLSX.RowInfo[] | undefined
    for (let c = 0; c < cols; c++) {
      const i = cw?.[c]
      colX[c + 1] = colX[c]! + (i?.hidden ? 0 : i?.wpx ?? (i?.wch ? Math.round(i.wch * 7 + 5) : COL_W))
    }
    for (let r = 0; r < rows; r++) {
      const i = rows <= 200_000 ? rh?.[r] : undefined
      rowY[r + 1] = rowY[r]! + (i?.hidden ? 0 : i?.hpx ?? (i?.hpt ? Math.round(i.hpt * 4 / 3) : ROW_H))
    }
    return { colX, rowY }
  }, [ws, rows, cols, model?.structural, sm])
  const { colX, rowY } = geo
  const fW = colX[fc]!, fH = rowY[fr]!

  const merges = useMemo(() => {
    const list = ((ws?.['!merges'] ?? []) as XLSX.Range[]).slice(0, 5000)
    const covered = new Set<string>()
    for (const m of list) if ((m.e.r - m.s.r + 1) * (m.e.c - m.s.c + 1) <= 10_000) for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) covered.add(`${r},${c}`)
    return { list, covered }
  }, [ws, model?.structural])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setView({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [model])
  useEffect(() => { box.current?.scrollTo(0, 0); setScroll({ x: 0, y: 0 }); setSel({ r: 0, c: 0 }); setSelKind(null); setEditing(null) }, [active])

  const touch = useCallback(() => {
    setTick((n) => n + 1)
    if (!model) return
    session.markDirty(() => buildXlsx(model, () => askConfirm({ title: 'Save by rewriting the workbook?', body: `This edit can't be patched into the original file. ${REWRITE_NOTE}`, confirmLabel: 'Rewrite and save' })))
  }, [model, session])

  const sx = (c: number) => gutW + colX[c]! - (c >= fc ? scroll.x : 0)
  const sy = (r: number) => HEAD_H + rowY[r]! - (r >= fr ? scroll.y : 0)

  const ensureVisible = (r: number, c: number) => {
    const el = box.current
    if (!el) return
    const availW = view.w - gutW - fW, availH = view.h - HEAD_H - fH
    let { x, y } = scroll
    if (c >= fc) { const l = colX[c]! - fW, rt = colX[c + 1]! - fW; if (l < x) x = l; else if (rt > x + availW) x = rt - availW }
    if (r >= fr) { const t = rowY[r]! - fH, b = rowY[r + 1]! - fH; if (t < y) y = t; else if (b > y + availH) y = b - availH }
    if (x !== scroll.x) el.scrollLeft = x
    if (y !== scroll.y) el.scrollTop = y
  }
  const select = (r: number, c: number, kind: 'row' | 'col' | null = null) => {
    const n = { r: clamp(r, 0, rows - 1), c: clamp(c, 0, cols - 1) }
    setSel(n); setSelKind(kind); ensureVisible(n.r, n.c)
  }

  const raw = (r: number, c: number) => rawText(cellAt(ws, addr(r, c)))
  const startEdit = (text?: string, where: 'cell' | 'bar' = 'cell') => { if (canEdit) setEditing({ r: sel.r, c: sel.c, text: text ?? raw(sel.r, sel.c), where }) }
  const commit = (move?: 'down' | 'right' | 'none') => {
    const e = editing
    if (!e || !model) return
    setEditing(null)
    if (e.text !== raw(e.r, e.c)) { setCell(model, active, addr(e.r, e.c), e.text); touch() }
    if (move === 'down') select(e.r + 1, e.c); else if (move === 'right') select(e.r, e.c + 1)
    frame.current?.focus({ preventScroll: true })
  }
  const clearCell = () => { if (canEdit && model && cellAt(ws, addr(sel.r, sel.c))) { setCell(model, active, addr(sel.r, sel.c), ''); touch() } }

  const needRewriteOk = async (): Promise<boolean> => {
    if (!model || model.structural || noted.current) return true
    const ok = await askConfirm({ title: 'Rewrite the workbook on save?', body: REWRITE_NOTE, confirmLabel: 'Continue' })
    if (ok) noted.current = true
    return ok
  }
  const structure = async (run: (m: Model) => void) => { if (!model || !canEdit || !(await needRewriteOk())) return; run(model); touch() }
  const doInsertRow = (at: number) => void structure((m) => insertRows(m, active, at))
  const doDeleteRow = (at: number) => void structure((m) => deleteRows(m, active, at))
  const doInsertCol = (at: number) => void structure((m) => insertCols(m, active, at))
  const doDeleteCol = (at: number) => void structure((m) => deleteCols(m, active, at))
  const doAddSheet = () => void structure((m) => setActive(addSheet(m)))
  const doDeleteSheet = async (n: string) => {
    if (!model || model.sheets.filter((s) => !s.hidden).length < 2) return
    if (!(await needRewriteOk())) return
    if (!(await askConfirm({ title: `Delete sheet "${n}"?`, body: 'Formulas that pointed at it will show #REF!. Every save is a version, so History can bring it back.', confirmLabel: 'Delete sheet', danger: true }))) return
    deleteSheet(model, n)
    if (active === n) setActive(model.sheets.find((s) => !s.hidden)?.name ?? '')
    touch()
  }
  const finishRename = async () => {
    if (!renaming || !model) return
    const { from, text } = renaming
    if (text === from) return setRenaming(null)
    const bad = validSheetName(model, text, from)
    if (bad) return setRenaming({ ...renaming, err: bad })
    if (!(await needRewriteOk())) return setRenaming(null)
    renameSheet(model, from, text)
    if (active === from) setActive(text)
    setRenaming(null); touch()
  }

  const onKey = (e: RKeyboardEvent) => {
    if (editing) return
    const mod = e.metaKey || e.ctrlKey
    const go = (dr: number, dc: number) => { e.preventDefault(); select(sel.r + dr, sel.c + dc) }
    const page = Math.max(1, Math.floor((view.h - HEAD_H - fH) / ROW_H) - 1)
    switch (e.key) {
      case 'ArrowDown': return go(1, 0)
      case 'ArrowUp': return go(-1, 0)
      case 'ArrowLeft': return go(0, -1)
      case 'ArrowRight': return go(0, 1)
      case 'Tab': return go(0, e.shiftKey ? -1 : 1)
      case 'PageDown': return go(page, 0)
      case 'PageUp': return go(-page, 0)
      case 'Home': e.preventDefault(); return select(mod ? 0 : sel.r, 0)
      case 'End': e.preventDefault(); return select(mod ? dims.rows - 1 : sel.r, mod ? dims.cols - 1 : Math.max(0, dims.cols - 1))
      case 'Enter': e.preventDefault(); return canEdit ? startEdit() : go(e.shiftKey ? -1 : 1, 0)
      case 'F2': e.preventDefault(); return startEdit()
      case 'Delete': case 'Backspace': e.preventDefault(); return clearCell()
      default:
        if (canEdit && e.key.length === 1 && !mod && !e.altKey) { e.preventDefault(); startEdit(e.key) }
    }
  }

  if (err) return <ViewerError name={name} message={err} />
  if (!model || !ws || !sm) return <Skeleton lines={6} />

  // ---- draw ----
  const availW = Math.max(0, view.w - gutW - fW), availH = Math.max(0, view.h - HEAD_H - fH)
  const c0 = firstAfter(colX, fW + scroll.x, fc, cols), r0 = firstAfter(rowY, fH + scroll.y, fr, rows)
  const visCols: number[] = [], visRows: number[] = []
  for (let c = 0; c < fc; c++) visCols.push(c)
  for (let c = c0; c < cols && colX[c]! - fW - scroll.x < availW; c++) visCols.push(c)
  for (let r = 0; r < fr; r++) visRows.push(r)
  for (let r = r0; r < rows && rowY[r]! - fH - scroll.y < availH && visRows.length < 400; r++) visRows.push(r)

  const cellStyle = (r: number, c: number, cell: XLSX.CellObject | undefined, w: number, h: number): CSSProperties => {
    const look = model.looks[sm.styleOf.get(addr(r, c)) ?? 0]
    const align = look?.align ?? (cell?.t === 'n' ? 'right' : cell?.t === 'b' || cell?.t === 'e' ? 'center' : 'left')
    const fz = (r < fr ? 1 : 0) + (c < fc ? 1 : 0)
    return {
      left: sx(c), top: sy(r), width: w, height: h, zIndex: fz,
      textAlign: align, ...(look?.fill ? { background: look.fill } : {}), ...(ink(look) ? { color: ink(look) } : {}),
      ...(look?.bold ? { fontWeight: 700 } : {}), ...(look?.italic ? { fontStyle: 'italic' } : {}), ...(look?.underline ? { textDecoration: 'underline' } : {}),
      ...(look?.wrap ? { whiteSpace: 'pre-wrap', lineHeight: '1.25' } : {}),
    }
  }
  const out: React.ReactNode[] = []
  const paint = (r: number, c: number, w: number, h: number) => {
    const a = addr(r, c), cell = cellAt(ws, a)
    const stale = model.stale.has(key(active, a))
    const isSel = sel.r === r && sel.c === c
    out.push(
      <div key={a} role="gridcell" aria-selected={isSel} className={`xl-cell${cell?.t === 'e' ? ' err' : ''}${stale ? ' stale' : ''}`} style={cellStyle(r, c, cell, w, h)}
        title={stale ? 'Value will update when opened in Excel' : cell?.f ? `=${cell.f}` : undefined}
        onMouseDown={(e) => { if (e.button === 0) { if (editing) commit(); select(r, c); frame.current?.focus({ preventScroll: true }) } }}
        onDoubleClick={() => { select(r, c); startEdit(raw(r, c)) }}>{shown(cell)}</div>,
    )
  }
  for (const r of visRows) for (const c of visCols) if (!merges.covered.has(`${r},${c}`)) paint(r, c, colX[c + 1]! - colX[c]!, rowY[r + 1]! - rowY[r]!)
  for (const m of merges.list) {
    const x = sx(m.s.c), y = sy(m.s.r), w = colX[m.e.c + 1]! - colX[m.s.c]!, h = rowY[m.e.r + 1]! - rowY[m.s.r]!
    if (x + w < gutW || y + h < HEAD_H || x > view.w || y > view.h) continue
    const a = addr(m.s.r, m.s.c), cell = cellAt(ws, a)
    out.push(<div key={`m${a}`} role="gridcell" className="xl-cell xl-merged" style={{ ...cellStyle(m.s.r, m.s.c, cell, w, h), zIndex: 1 }}
      onMouseDown={() => { if (editing) commit(); select(m.s.r, m.s.c); frame.current?.focus({ preventScroll: true }) }}>{shown(cell)}</div>)
  }
  const selRect = { left: sx(sel.c), top: sy(sel.r), width: colX[sel.c + 1]! - colX[sel.c]!, height: rowY[sel.r + 1]! - rowY[sel.r]! }
  const headMenu = (kind: 'row' | 'col', i: number, e: React.MouseEvent) => {
    e.preventDefault()
    select(kind === 'row' ? i : sel.r, kind === 'col' ? i : sel.c, kind)
    if (!canEdit) return
    const items: MenuItem[] = kind === 'row'
      ? [{ label: 'Insert row above', onSelect: () => doInsertRow(i) }, { label: 'Insert row below', onSelect: () => doInsertRow(i + 1) }, 'sep', { label: 'Delete row', danger: true, onSelect: () => doDeleteRow(i) }]
      : [{ label: 'Insert column left', onSelect: () => doInsertCol(i) }, { label: 'Insert column right', onSelect: () => doInsertCol(i + 1) }, 'sep', { label: 'Delete column', danger: true, onSelect: () => doDeleteCol(i) }]
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const cur = cellAt(ws, addr(sel.r, sel.c))
  const barText = editing ? editing.text : raw(sel.r, sel.c)
  const visibleSheets = model.sheets.filter((s) => !s.hidden)

  return (
    <div className="xl-view">
      <div className="xl-bar" role="toolbar" aria-label="Formula bar">
        <span className="xl-addr tnum" aria-label="Cell address">{addr(sel.r, sel.c)}</span>
        <span className="xl-fx" aria-hidden="true">fx</span>
        <input className="xl-fxin" aria-label="Formula bar" value={barText} readOnly={!canEdit} spellCheck={false}
          placeholder={canEdit ? '' : 'View only'}
          onFocus={() => { if (canEdit && !editing) startEdit(raw(sel.r, sel.c), 'bar') }}
          onChange={(e) => setEditing((p) => (p ? { ...p, text: e.target.value } : { r: sel.r, c: sel.c, text: e.target.value, where: 'bar' }))}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit('down') } else if (e.key === 'Escape') { e.preventDefault(); setEditing(null); frame.current?.focus() } }}
          onBlur={() => { if (editing?.where === 'bar') commit() }} />
        {cur?.f && model.stale.has(key(active, addr(sel.r, sel.c))) && <span className="hint xl-stale">value pending</span>}
        {canEdit && (
          <span className="xl-tools">
            <Button size="sm" variant="ghost" onClick={() => doInsertRow(sel.r)}>+ Row</Button>
            <Button size="sm" variant="ghost" onClick={() => doDeleteRow(sel.r)}>− Row</Button>
            <Button size="sm" variant="ghost" onClick={() => doInsertCol(sel.c)}>+ Column</Button>
            <Button size="sm" variant="ghost" onClick={() => doDeleteCol(sel.c)}>− Column</Button>
          </span>
        )}
      </div>
      <div ref={box} className="xl-scroll" onScroll={(e) => { const t = e.currentTarget; cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(() => setScroll({ x: t.scrollLeft, y: t.scrollTop })) }}>
        <div style={{ width: gutW + colX[cols]! + 1, height: HEAD_H + rowY[rows]! + 1 }}>
          <div ref={frame} className="xl-frame" style={{ width: view.w, height: view.h }} tabIndex={0} role="grid" aria-label={active} aria-rowcount={dims.rows} aria-colcount={dims.cols} onKeyDown={onKey}>
            {out}
            {!editing && <div className="xl-sel" style={selRect} />}
            {editing?.where === 'cell' && (
              <input className="xl-edit" autoFocus value={editing.text} spellCheck={false} aria-label={`Edit ${addr(editing.r, editing.c)}`}
                style={{ left: sx(editing.c), top: sy(editing.r), minWidth: colX[editing.c + 1]! - colX[editing.c]!, height: rowY[editing.r + 1]! - rowY[editing.r]! }}
                onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') { e.preventDefault(); commit(e.shiftKey ? 'none' : 'down') }
                  else if (e.key === 'Tab') { e.preventDefault(); commit('right') }
                  else if (e.key === 'Escape') { e.preventDefault(); setEditing(null); frame.current?.focus() }
                }}
                onBlur={() => commit('none')} />
            )}
            {visRows.map((r) => <div key={`r${r}`} className={`xl-rh${selKind === 'row' && sel.r === r ? ' on' : sel.r === r ? ' cur' : ''}`} style={{ top: sy(r), height: rowY[r + 1]! - rowY[r]!, width: gutW, zIndex: r < fr ? 4 : 3 }}
              onMouseDown={() => { select(r, sel.c, 'row'); frame.current?.focus({ preventScroll: true }) }} onContextMenu={(e) => headMenu('row', r, e)}>{r + 1}</div>)}
            {visCols.map((c) => <div key={`c${c}`} className={`xl-ch${selKind === 'col' && sel.c === c ? ' on' : sel.c === c ? ' cur' : ''}`} style={{ left: sx(c), width: colX[c + 1]! - colX[c]!, height: HEAD_H, zIndex: c < fc ? 5 : 4 }}
              onMouseDown={() => { select(sel.r, c, 'col'); frame.current?.focus({ preventScroll: true }) }} onContextMenu={(e) => headMenu('col', c, e)}>{colName(c)}</div>)}
            <div className="xl-corner" style={{ width: gutW, height: HEAD_H }} />
          </div>
        </div>
      </div>
      <div className="xl-tabs" role="tablist" aria-label="Sheets">
        {visibleSheets.map((s) => renaming?.from === s.name
          ? <span key={s.name} className="xl-tab-edit"><input autoFocus value={renaming.text} aria-label="Sheet name" aria-invalid={!!renaming.err} title={renaming.err} onChange={(e) => setRenaming({ ...renaming, text: e.target.value, err: undefined })}
              onKeyDown={(e) => { if (e.key === 'Enter') void finishRename(); else if (e.key === 'Escape') setRenaming(null) }} onBlur={() => void finishRename()} />{renaming.err && <span className="error-text">{renaming.err}</span>}</span>
          : <button key={s.name} type="button" role="tab" aria-selected={s.name === active} className={`xl-tab${s.name === active ? ' on' : ''}`} onClick={() => setActive(s.name)}
              onDoubleClick={() => { if (canEdit) setRenaming({ from: s.name, text: s.name }) }}
              onContextMenu={(e) => { e.preventDefault(); if (!canEdit) return; setActive(s.name); setMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Rename sheet', onSelect: () => setRenaming({ from: s.name, text: s.name }) }, { label: 'Delete sheet', danger: true, onSelect: () => void doDeleteSheet(s.name) }] }) }}>{s.name}</button>)}
        {canEdit && <Button size="sm" variant="ghost" aria-label="Add sheet" onClick={doAddSheet}>+</Button>}
      </div>
      <div className="xl-foot hint" role="note">
        <span className="tnum">{dims.rows.toLocaleString()} rows × {dims.cols.toLocaleString()} columns</span>
        <span>{!model.editable ? 'This file type opens view-only. Use Open in default app to edit it.' : !editable ? 'View only.' : model.structural ? 'This save will rewrite the workbook: styling, charts and images may be simplified.' : 'Cell edits are saved into the original file, so styling, charts and images are kept. Formulas recalculate here and again when opened in Excel.'}</span>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}
