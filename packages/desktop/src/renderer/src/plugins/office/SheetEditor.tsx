import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent } from 'react'
import * as XLSX from 'xlsx'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { ViewerError } from '../../components/viewer/ViewerStates'
import { askConfirm, Button, ContextMenu, SegmentedControl, Skeleton, Spinner, type MenuItem } from '../../ui'
import { LibreOfficeHint } from './OfficeHint'
import { OfficeToolbar } from './OfficeToolbar'
import { SheetPrinted } from './SheetPrinted'
import { useSlidePdf } from './SlidePdf'
import { CfEngine, type CfResult } from './sheetCond'
import { key } from './sheetFormula'
import { heightForLines, linesThatFit, wrapLineCount } from './sheetFit'
import { ctrlJump, fmtStat, hitIndex, prefixSums, rectOf, selectionStats, toTsv, visibleWindow, type Rect } from './sheetGeom'
import { addSheet, buildXlsx, deleteCols, deleteRows, deleteSheet, insertCols, insertRows, openModel, rawText, renameSheet, REWRITE_NOTE, setCell, shown, sheetDims, validSheetName, type Model } from './sheetModel'
import { bigSource, cfEnv, smallSource, type SheetSource } from './sheetSource'
import type { Edge, Look } from './sheetStyles'
import type { OfficeProps } from './types'
import { SHEET_GRID } from '../../lib/artColors'
import { t, tn, localeTag } from '../../../../shared/i18n'

const FIT_MAX_ROWS = 20_000, FIT_MAX_CELLS = 3000 // row auto-fit measures at most this many wrapped cells, and not at all on taller sheets
const HEAD_H = 24, ROW_H = 20, COL_W = 64, MIN_ROWS = 50, MIN_COLS = 26
const GRID = SHEET_GRID
const ZOOM_KEY = 'boathouse.office.sheetZoom'
const colName = (c: number) => XLSX.utils.encode_col(c)
const addr = (r: number, c: number) => XLSX.utils.encode_cell({ r, c })
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const storedZoom = () => { try { const z = Number(localStorage.getItem(ZOOM_KEY)); return z >= 0.5 && z <= 2 ? z : 1 } catch { return 1 } }

let ctx: CanvasRenderingContext2D | null | undefined
/** Width of a string in a CSS font, for "####" and overflow decisions. */
function textWidth(text: string, font: string): number {
  if (ctx === undefined) ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (!ctx) return text.length * 7
  ctx.font = font
  return ctx.measureText(text).width
}

const EDGE_CSS: Record<Edge['style'], string> = { thin: '1px solid', hair: '1px dotted', medium: '2px solid', thick: '3px solid', dashed: '1px dashed', dotted: '1px dotted', double: '3px double' }
const edgeCss = (e: Edge | undefined) => (e ? `${EDGE_CSS[e.style]} ${e.color}` : undefined)
const FALLBACK = 'Calibri, Carlito, "Helvetica Neue", Arial, sans-serif'
const family = (name: string | undefined) => (name ? `"${name.replace(/"/g, '')}", ${FALLBACK}` : FALLBACK)

interface Pt { r: number; c: number }
interface Editing { r: number; c: number; text: string; where: 'cell' | 'bar' }
type Kind = 'row' | 'col' | 'all' | null

export default function SheetEditor({ name, load, editable, session, pdf, exact, fileId, version }: OfficeProps) {
  const [model, setModel] = useState<Model | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [bigTick, setBigTick] = useState(0)
  const [active, setActive] = useState('')
  const [sel, setSel] = useState<Pt>({ r: 0, c: 0 })
  const [ext, setExt] = useState<Pt | null>(null)
  const [kind, setKind] = useState<Kind>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [scroll, setScroll] = useState({ x: 0, y: 0 })
  const [view, setView] = useState({ w: 600, h: 400 })
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [renaming, setRenaming] = useState<{ from: string; text: string; err?: string } | null>(null)
  const [zoom, setZoomState] = useState(storedZoom)
  const [mode, setMode] = useState<'grid' | 'printed'>('grid')
  const [printZoom, setPrintZoom] = useState(1)
  const [page, setPage] = useState(1)
  const [nameText, setNameText] = useState<string | null>(null)
  const [openMs, setOpenMs] = useState(0) // parse time after the bytes arrived (the first screen of a huge sheet counts, not the rest)
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const printedBox = useRef<HTMLDivElement>(null)
  const noted = useRef(false)
  const raf = useRef(0)
  const live = useRef({ sel, ext, kind })
  live.current = { sel, ext, kind }
  const savedScroll = useRef({ x: 0, y: 0 })
  const setZoom = (z: number) => { const v = clamp(Math.round(z * 100) / 100, 0.5, 2); setZoomState(v); try { localStorage.setItem(ZOOM_KEY, String(v)) } catch { /* private mode */ } }

  useEffect(() => {
    let dead = false
    setModel(null); setErr(null)
    void (async () => {
      try {
        const bytes = new Uint8Array(await load())
        const t0 = performance.now()
        const m = await openModel(bytes, name)
        if (dead) return
        setOpenMs(Math.round(performance.now() - t0))
        setModel(m)
        setActive(m.sheets.find((s) => !s.hidden)?.name ?? m.sheets[0]?.name ?? '')
        session.clean()
      } catch (e) { if (!dead) setErr(errText(e)) }
    })()
    return () => { dead = true }
  }, [load, name]) // eslint-disable-line react-hooks/exhaustive-deps

  const ws = model?.wb.Sheets[active]
  const sm = model?.sheets.find((s) => s.name === active)
  const canEdit = editable && !!model?.editable && !sm?.big

  // A huge sheet streams in: redraw as rows arrive.
  useEffect(() => {
    const b = sm?.big
    if (!b) return
    const f = () => setBigTick((n) => n + 1)
    b.listeners.add(f)
    return () => { b.listeners.delete(f) }
  }, [sm?.big])

  const dims = sm?.big ? { rows: sm.big.rows, cols: sm.big.cols } : sheetDims(ws)
  const rows = Math.min(1_048_576, Math.max(dims.rows + 1, MIN_ROWS)), cols = Math.min(16_384, Math.max(dims.cols + 1, MIN_COLS))
  const fr = Math.min(sm?.frozen?.rows ?? 0, rows - 1), fc = Math.min(sm?.frozen?.cols ?? 0, cols - 1)
  const gutW = Math.round(16 + 8 * String(rows).length)

  const src: SheetSource | null = useMemo(() => (!model || !sm || !ws ? null : sm.big ? bigSource(sm.big) : smallSource(ws, sm, dims.rows, dims.cols)),
    [model, sm, ws, dims.rows, dims.cols, bigTick, model?.structural]) // eslint-disable-line react-hooks/exhaustive-deps
  const eng = useMemo(() => (!model || !sm || !src ? null : new CfEngine(sm.cf, model.dxfs, cfEnv(src, sm.big))), [model, sm, src, sm?.big && sm.big.done])
  useEffect(() => { eng?.reset() }, [tick, eng])

  // Prefix sums of column widths and row heights at the current zoom (rows keep one height past 200k so a huge sheet costs no memory).
  // Rows whose file gives no height grow to hold their wrapped cells (measured once per sheet at zoom 1; skipped on big view-only sheets).
  const fitRows = useMemo(() => {
    const out = new Map<number, number>()
    if (!src || !sm || !model || sm.big || src.rows > FIT_MAX_ROWS) return out
    const dw = sm.defaultW ?? COL_W, dh = sm.defaultH ?? ROW_H
    const merged = new Map<string, XLSX.Range>()
    for (const m of src.merges) merged.set(`${m.s.r},${m.s.c}`, m)
    const colPx = (c: number) => src.colW(c) ?? dw
    let budget = FIT_MAX_CELLS
    src.each(0, 0, src.rows - 1, src.cols - 1, (r, c, cell) => {
      if (budget <= 0 || src.rowH(r) !== undefined) return
      const look = model.looks[src.style(r, c) || sm.colStyle.get(c) || 0]
      if (!look?.wrap) return
      const m = merged.get(`${r},${c}`)
      if (m && m.e.r !== m.s.r) return // a block spanning rows: its height is shared, not ours to set
      budget--
      let w = 0
      for (let k = c; k <= (m?.e.c ?? c); k++) w += colPx(k)
      const px = look.size ? look.size * 4 / 3 : (model.base.size ?? 11) * 4 / 3
      const font = `${look.italic ? 'italic ' : ''}${look.bold ? 'bold ' : ''}${px}px ${family(look.font ?? model.base.name)}`
      const lines = wrapLineCount(shown(cell), w - 2 * (3 + (look.indent ? look.indent * 9 : 0)), (t) => textWidth(t, font))
      const h = heightForLines(lines, px)
      if (h > dh && h > (out.get(r) ?? 0)) out.set(r, h)
    })
    return out
  }, [src, sm, model, tick, bigTick]) // eslint-disable-line react-hooks/exhaustive-deps

  const geo = useMemo(() => {
    if (!src || !sm) return { colX: new Float64Array(2), rowY: new Float64Array(2) }
    const dw = sm.defaultW ?? COL_W, dh = sm.defaultH ?? ROW_H
    const colX = prefixSums(cols, (c) => { const w = src.colW(c); return w === 0 ? 0 : Math.max(2, Math.round((w ?? dw) * zoom)) })
    const rowY = prefixSums(rows, (r) => { const h = rows <= 400_000 ? src.rowH(r) : undefined; return h === 0 ? 0 : Math.max(4, Math.round((h ?? fitRows.get(r) ?? dh) * zoom)) })
    return { colX, rowY }
  }, [src, sm, rows, cols, zoom, model?.structural, bigTick, fitRows])
  const { colX, rowY } = geo
  const fW = colX[fc]!, fH = rowY[fr]!

  const merges = useMemo(() => {
    const list = (src?.merges ?? []).slice(0, 5000)
    const covered = new Set<number>(), origin = new Map<number, XLSX.Range>()
    const k = (r: number, c: number) => r * 16_384 + c
    for (const m of list) {
      origin.set(k(m.s.r, m.s.c), m)
      if ((m.e.r - m.s.r + 1) * (m.e.c - m.s.c + 1) <= 10_000) for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) if (r !== m.s.r || c !== m.s.c) covered.add(k(r, c))
    }
    return { list, covered, origin, k }
  }, [src, model?.structural])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => { if (el.clientWidth) setView({ w: el.clientWidth, h: el.clientHeight }) })
    ro.observe(el)
    if (el.clientWidth) setView({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [model])
  useEffect(() => { box.current?.scrollTo(0, 0); setScroll({ x: 0, y: 0 }); setSel({ r: 0, c: 0 }); setExt(null); setKind(null); setEditing(null) }, [active])
  useEffect(() => { if (mode === 'grid' && box.current) { box.current.scrollTo(savedScroll.current.x, savedScroll.current.y) } }, [mode])

  const touch = useCallback(() => {
    setTick((n) => n + 1)
    if (!model) return
    session.markDirty(() => buildXlsx(model, () => askConfirm({ title: t('Save by rewriting the workbook?'), body: `This edit can't be patched into the original file. ${REWRITE_NOTE}`, confirmLabel: t('Rewrite and save') })))
  }, [model, session])

  // ---- printed view ----
  const pdfKey = fileId && version !== undefined ? `${fileId}:${version}` : undefined
  const sp = useSlidePdf(mode === 'printed' && exact === 'ready' && !!pdf, pdfKey, pdf)
  useEffect(() => { if (exact === 'none' && mode === 'printed') setMode('grid') }, [exact, mode])

  const sx = (c: number) => gutW + colX[c]! - (c >= fc ? scroll.x : 0)
  const sy = (r: number) => HEAD_H + rowY[r]! - (r >= fr ? scroll.y : 0)

  const ensureVisible = (r: number, c: number) => {
    const el = box.current
    if (!el) return
    const availW = view.w - gutW - fW, availH = view.h - HEAD_H - fH
    let x = el.scrollLeft, y = el.scrollTop
    if (c >= fc) { const l = colX[c]! - fW, rt = colX[c + 1]! - fW; if (l < x) x = l; else if (rt > x + availW) x = rt - availW }
    if (r >= fr) { const t = rowY[r]! - fH, b = rowY[r + 1]! - fH; if (t < y) y = t; else if (b > y + availH) y = b - availH }
    if (x !== el.scrollLeft) el.scrollLeft = x
    if (y !== el.scrollTop) el.scrollTop = y
  }
  const moveTo = (p: Pt, extend: boolean, kindNext: Kind = null) => {
    const n = { r: clamp(p.r, 0, rows - 1), c: clamp(p.c, 0, cols - 1) }
    if (extend) { const a = live.current.sel; setExt(n.r === a.r && n.c === a.c ? null : n) } else { setSel(n); setExt(null) }
    setKind(kindNext)
    ensureVisible(n.r, n.c)
  }
  const select = (r: number, c: number, k: Kind = null) => moveTo({ r, c }, false, k)
  const range: Rect = rectOf(sel, ext ?? sel)
  const wholeCols = (c0: number, c1: number) => { setSel({ r: 0, c: c0 }); setExt({ r: rows - 1, c: c1 }); setKind('col') }
  const wholeRows = (r0: number, r1: number) => { setSel({ r: r0, c: 0 }); setExt({ r: r1, c: cols - 1 }); setKind('row') }
  const selectAll = () => { setSel({ r: 0, c: 0 }); setExt({ r: rows - 1, c: cols - 1 }); setKind('all') }

  const raw = (r: number, c: number) => rawText(src?.get(r, c))
  const startEdit = (text?: string, where: 'cell' | 'bar' = 'cell') => { if (canEdit) setEditing({ r: sel.r, c: sel.c, text: text ?? raw(sel.r, sel.c), where }) }
  const dropping = useRef(false)
  const commit = (move?: 'down' | 'right' | 'none') => {
    const e = editing
    if (!e || !model || dropping.current) return
    setEditing(null)
    if (e.text !== raw(e.r, e.c)) { setCell(model, active, addr(e.r, e.c), e.text); touch() }
    if (move === 'down') select(e.r + 1, e.c); else if (move === 'right') select(e.r, e.c + 1)
    frame.current?.focus({ preventScroll: true })
  }
  /** Escape: the typed text goes. Moving the focus blurs the field, and a blur saves, so it is told not to. */
  const cancelEdit = () => { dropping.current = true; setEditing(null); frame.current?.focus({ preventScroll: true }); dropping.current = false }
  const clearCells = () => {
    if (!canEdit || !model || !src) return
    const cells: string[] = []
    for (let r = range.r0; r <= Math.min(range.r1, dims.rows - 1) && cells.length <= 200; r++) for (let c = range.c0; c <= Math.min(range.c1, dims.cols - 1); c++) if (src.get(r, c)) cells.push(addr(r, c))
    if (!cells.length || cells.length > 200) return
    for (const a of cells) setCell(model, active, a, '')
    touch()
  }

  const needRewriteOk = async (): Promise<boolean> => {
    if (!model || model.structural || noted.current) return true
    const ok = await askConfirm({ title: t('Rewrite the workbook on save?'), body: REWRITE_NOTE, confirmLabel: t('Continue') })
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
    if (!(await askConfirm({ title: `Delete sheet "${n}"?`, body: 'Formulas that pointed at it will show #REF!. Every save is a version, so History can bring it back.', confirmLabel: t('Delete sheet'), danger: true }))) return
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

  // ---- pointer: click, shift+click, drag, headers ----
  const hit = (cx: number, cy: number) => {
    const rc = frame.current!.getBoundingClientRect(), el = box.current!
    const x = cx - rc.left, y = cy - rc.top
    return {
      r: hitIndex(rowY, rows, fr, el.scrollTop, Math.max(0, y - HEAD_H)), c: hitIndex(colX, cols, fc, el.scrollLeft, Math.max(0, x - gutW)),
      inCol: y < HEAD_H, inRow: x < gutW, x, y,
    }
  }
  const drag = useRef<{ kind: 'cell' | 'row' | 'col'; timer: number; last: { x: number; y: number } } | null>(null)
  const stopDrag = useCallback(() => {
    if (drag.current) { window.clearInterval(drag.current.timer); drag.current = null }
    window.removeEventListener('mousemove', onDragMove) // eslint-disable-line @typescript-eslint/no-use-before-define
    window.removeEventListener('mouseup', stopDrag)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const dragTo = (cx: number, cy: number) => {
    const d = drag.current
    if (!d || !frame.current || !box.current) return
    const h = hit(cx, cy)
    if (d.kind === 'cell') moveTo({ r: h.r, c: h.c }, true)
    else if (d.kind === 'row') { const a = live.current.sel; setExt({ r: h.r, c: cols - 1 }); setSel({ r: a.r, c: 0 }); ensureVisible(h.r, a.c) }
    else { const a = live.current.sel; setExt({ r: rows - 1, c: h.c }); setSel({ r: 0, c: a.c }); ensureVisible(a.r, h.c) }
  }
  const dragRef = useRef(dragTo); dragRef.current = dragTo // the listeners outlive a render: they call the latest closure
  const onDragMove = useCallback((e: MouseEvent) => { if (drag.current) { drag.current.last = { x: e.clientX, y: e.clientY }; dragRef.current(e.clientX, e.clientY) } }, [])
  const startDrag = (k: 'cell' | 'row' | 'col', e: { clientX: number; clientY: number }) => {
    const timer = window.setInterval(() => { // edge auto-scroll while the pointer is held outside the body
      const d = drag.current, el = box.current
      if (!d || !el) return
      const rc = el.getBoundingClientRect()
      const dx = d.last.x < rc.left + gutW ? -24 : d.last.x > rc.right ? 24 : 0, dy = d.last.y < rc.top + HEAD_H ? -24 : d.last.y > rc.bottom ? 24 : 0
      if (dx || dy) { el.scrollBy(dx, dy); dragRef.current(d.last.x, d.last.y) }
    }, 45)
    drag.current = { kind: k, timer, last: { x: e.clientX, y: e.clientY } }
    window.addEventListener('mousemove', onDragMove)
    window.addEventListener('mouseup', stopDrag)
  }
  useEffect(() => stopDrag, [stopDrag])

  const onMouseDown = (e: RMouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.xl-edit') || !frame.current) return
    e.preventDefault()
    if (editing) commit()
    frame.current.focus({ preventScroll: true })
    const h = hit(e.clientX, e.clientY)
    const a = live.current.sel
    if (h.inCol && h.inRow) return selectAll()
    if (h.inCol) {
      if (e.shiftKey) wholeCols(Math.min(a.c, h.c), Math.max(a.c, h.c)); else { setSel({ r: 0, c: h.c }); setExt({ r: rows - 1, c: h.c }); setKind('col') }
      return startDrag('col', e)
    }
    if (h.inRow) {
      if (e.shiftKey) wholeRows(Math.min(a.r, h.r), Math.max(a.r, h.r)); else { setSel({ r: h.r, c: 0 }); setExt({ r: h.r, c: cols - 1 }); setKind('row') }
      return startDrag('row', e)
    }
    // A click inside a merged range selects its top-left cell.
    const mg = merges.list.find((m) => h.r >= m.s.r && h.r <= m.e.r && h.c >= m.s.c && h.c <= m.e.c)
    const tr = mg ? mg.s.r : h.r, tc = mg ? mg.s.c : h.c
    moveTo({ r: tr, c: tc }, e.shiftKey)
    startDrag('cell', e)
  }
  const onDoubleClick = (e: RMouseEvent) => {
    if (!canEdit || !frame.current) return
    const h = hit(e.clientX, e.clientY)
    if (h.inCol || h.inRow) return
    const mg = merges.list.find((m) => h.r >= m.s.r && h.r <= m.e.r && h.c >= m.s.c && h.c <= m.e.c)
    const r = mg ? mg.s.r : h.r, c = mg ? mg.s.c : h.c
    select(r, c)
    setEditing({ r, c, text: raw(r, c), where: 'cell' })
  }

  // ---- keyboard ----
  const sheetStep = (d: number) => {
    if (!model) return
    const vis = model.sheets.filter((s) => !s.hidden)
    const i = vis.findIndex((s) => s.name === active)
    const n = vis[clamp(i + d, 0, vis.length - 1)]
    if (n) setActive(n.name)
  }
  const filledAt = (r: number, c: number) => { const x = src?.get(r, c); return !!x && x.v !== undefined && x.v !== null && x.v !== '' }
  const onKey = (e: RKeyboardEvent) => {
    if (editing) return
    const mod = e.metaKey || e.ctrlKey
    if (mod && (e.key === 'PageDown' || e.key === 'PageUp')) { e.preventDefault(); e.stopPropagation(); return sheetStep(e.key === 'PageDown' ? 1 : -1) }
    if (mod && !e.altKey && e.key.toLowerCase() === 'a') { e.preventDefault(); return selectAll() }
    const base = e.shiftKey ? (live.current.ext ?? live.current.sel) : live.current.sel
    const step = (dr: number, dc: number) => {
      e.preventDefault()
      let p: Pt
      if (mod) p = ctrlJump(filledAt, base.r, base.c, dr, dc, rows - 1, cols - 1)
      else {
        p = { r: clamp(base.r + dr, 0, rows - 1), c: clamp(base.c + dc, 0, cols - 1) }
        while (dr && p.r > 0 && p.r < rows - 1 && rowY[p.r + 1]! === rowY[p.r]!) p = { ...p, r: p.r + dr } // hidden rows are skipped
        while (dc && p.c > 0 && p.c < cols - 1 && colX[p.c + 1]! === colX[p.c]!) p = { ...p, c: p.c + dc }
      }
      moveTo(p, e.shiftKey)
    }
    const pageRows = Math.max(1, Math.floor((view.h - HEAD_H - fH) / (ROW_H * zoom)) - 1)
    switch (e.key) {
      case 'ArrowDown': return step(1, 0)
      case 'ArrowUp': return step(-1, 0)
      case 'ArrowLeft': return step(0, -1)
      case 'ArrowRight': return step(0, 1)
      case 'Tab': return step(0, e.shiftKey ? -1 : 1)
      case 'PageDown': return step(pageRows, 0)
      case 'PageUp': return step(-pageRows, 0)
      case 'Home': e.preventDefault(); return moveTo({ r: mod ? 0 : base.r, c: 0 }, e.shiftKey)
      case 'End': e.preventDefault(); return moveTo({ r: mod ? Math.max(0, dims.rows - 1) : base.r, c: Math.max(0, dims.cols - 1) }, e.shiftKey)
      case 'Enter': e.preventDefault(); return canEdit ? startEdit() : step(e.shiftKey ? -1 : 1, 0)
      case 'F2': e.preventDefault(); return startEdit()
      case 'Delete': case 'Backspace': e.preventDefault(); return clearCells()
      default:
        if (canEdit && e.key.length === 1 && !mod && !e.altKey) { e.preventDefault(); startEdit(e.key) }
    }
  }
  const onRootKey = (e: RKeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || (e.target as HTMLElement).tagName === 'INPUT') return
    const z = mode === 'printed' ? printZoom : zoom, set = mode === 'printed' ? setPrintZoom : setZoom
    if (e.key === '=' || e.key === '+') { e.preventDefault(); e.stopPropagation(); set(Math.min(2, z + 0.1)) }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); e.stopPropagation(); set(Math.max(0.5, z - 0.1)) }
    else if (e.key === '0') { e.preventDefault(); e.stopPropagation(); set(1) }
  }
  const onCopy = (e: React.ClipboardEvent) => {
    if (editing || !src) return
    const r = { r0: range.r0, c0: range.c0, r1: Math.min(range.r1, Math.max(0, dims.rows - 1), range.r0 + 200_000), c1: Math.min(range.c1, Math.max(0, dims.cols - 1)) }
    e.clipboardData.setData('text/plain', toTsv(r, (rr, cc) => shown(src.get(rr, cc))))
    e.preventDefault()
  }

  // ---- selection statistics ----
  const stats = useMemo(() => {
    if (!src || !sm || (range.r0 === range.r1 && range.c0 === range.c1)) return null
    const r1 = Math.min(range.r1, dims.rows - 1), c1 = Math.min(range.c1, dims.cols - 1)
    if (sm.big) {
      const s = sm.big.stats(range.r0, range.c0, r1, c1)
      return { count: s.count, numeric: s.numeric, sum: s.sum, avg: s.numeric ? s.sum / s.numeric : null, min: s.numeric ? s.min : null, max: s.numeric ? s.max : null }
    }
    return selectionStats((cb) => src.each(range.r0, range.c0, r1, c1, (_r, _c, x) => cb(x.v as number | string | boolean, x.t === 'n')))
  }, [src, sm, range.r0, range.c0, range.r1, range.c1, dims.rows, dims.cols, tick, bigTick]) // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <ViewerError name={name} message={err} />
  if (!model || !ws || !sm || !src || !eng) {
    return (
      <div className="xl-view xl-loading" data-office="xlsx" data-state="loading" aria-busy="true">
        <OfficeToolbar label={t('Sheet tools')} />
        <div className="xl-bar" aria-hidden="true"><span className="xl-addr tnum" /><span className="xl-fx">{t('fx')}</span><span className="xl-fxin" /></div>
        <div className="xl-skel"><Skeleton lines={6} /></div>
        <div className="xl-tabs" aria-hidden="true" />
        <div className="xl-foot hint" aria-hidden="true">{'\u00a0'}</div>
      </div>
    )
  }

  // ---- draw ----
  const availW = Math.max(0, view.w - gutW - fW), availH = Math.max(0, view.h - HEAD_H - fH)
  const wc = visibleWindow(colX, cols, fc, scroll.x, availW), wr = visibleWindow(rowY, rows, fr, scroll.y, availH, 2, 400)
  const baseSize = (model.base.size ?? 11) * 4 / 3
  const baseFont = model.base.name

  interface Pane { key: string; rows: [number, number]; cols: [number, number]; fx: boolean; fy: boolean }
  const panes: Pane[] = []
  if (fr > 0 && fc > 0) panes.push({ key: 'corner', rows: [0, fr - 1], cols: [0, fc - 1], fx: true, fy: true })
  if (fr > 0) panes.push({ key: 'top', rows: [0, fr - 1], cols: [wc.first, wc.last], fx: false, fy: true })
  if (fc > 0) panes.push({ key: 'left', rows: [wr.first, wr.last], cols: [0, fc - 1], fx: true, fy: false })
  panes.push({ key: 'body', rows: [wr.first, wr.last], cols: [wc.first, wc.last], fx: false, fy: false })

  const lookOf = (r: number, c: number): Look | undefined => model.looks[src.style(r, c) || sm.colStyle.get(c) || 0]

  const cellNode = (r: number, c: number, x: number, y: number, w: number, h: number, ox: number, spanned: XLSX.Range | undefined): React.ReactNode => {
    const cell = src.get(r, c)
    const look = lookOf(r, c)
    const cf: CfResult | undefined = eng.empty ? undefined : eng.at(r, c)
    const has = cell !== undefined && cell.v !== undefined && cell.v !== null
    if (!has && !look?.fill && !look?.borders && !cf?.fill && !cf?.bar) return null
    const a = addr(r, c)
    const fill = cf?.fill ?? look?.fill
    const bold = cf?.bold ?? look?.bold, italic = cf?.italic ?? look?.italic
    const px = Math.max(5, (look?.size ? look.size * 4 / 3 : baseSize) * zoom)
    const fontStr = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${px}px ${family(look?.font ?? baseFont)}`
    const pad = 3 + (look?.indent ? look.indent * 9 * zoom : 0)
    let text = has ? shown(cell) : ''
    const type = cell?.t
    const align = look?.align ?? (type === 'n' ? 'right' : type === 'b' || type === 'e' ? 'center' : 'left')
    const wrap = !!look?.wrap
    if (type === 'n' && !wrap && text && textWidth(text, fontStr) + pad + 3 > w) text = '#'.repeat(Math.max(1, Math.floor((w - 4) / Math.max(1, textWidth('#', fontStr)))))
    // Left-aligned text runs on into empty cells to its right, as in Excel; the cell paints above its neighbours for that.
    const spill = has && !spanned && !wrap && align === 'left' && type !== 'n' && !!text && c + 1 < cols && !src.get(r, c + 1) && textWidth(text, fontStr) + pad > w
    const b = look?.borders
    const left = b?.l && (c === wc.first || !lookOf(r, c - 1)?.borders?.r) ? b.l : undefined, top = b?.t && (r === wr.first || !lookOf(r - 1, c)?.borders?.b) ? b.t : undefined
    const st: CSSProperties = {
      left: x, top: y, width: w, height: h, textAlign: align, fontSize: px, fontFamily: family(look?.font ?? baseFont),
      padding: `0 ${pad}px`,
      justifyContent: look?.valign === 'top' ? 'flex-start' : look?.valign === 'center' ? 'center' : 'flex-end',
      ...(fill ? { background: fill } : {}), ...((cf?.color ?? look?.color) ? { color: cf?.color ?? look?.color } : {}),
      ...(bold ? { fontWeight: 700 } : {}), ...(italic ? { fontStyle: 'italic' } : {}),
      ...((cf?.underline ?? look?.underline) || (cf?.strike ?? look?.strike) ? { textDecoration: [(cf?.underline ?? look?.underline) ? 'underline' : '', (cf?.strike ?? look?.strike) ? 'line-through' : ''].join(' ').trim() } : {}),
      ...(wrap ? { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.2 } : {}),
      ...(spill ? { overflow: 'visible', zIndex: 1 } : {}),
      ...(edgeCss(left) ? { borderLeft: edgeCss(left) } : {}), ...(edgeCss(top) ? { borderTop: edgeCss(top) } : {}),
      ...(edgeCss(b?.r) ? { borderRight: edgeCss(b?.r) } : {}), ...(edgeCss(b?.b) ? { borderBottom: edgeCss(b?.b) } : {}),
    }
    void ox
    const stale = model.stale.has(key(active, a))
    return (
      <div key={a} role="gridcell" aria-selected={sel.r === r && sel.c === c} data-a={a} className={`xl-cell${spanned ? ' xl-merged' : ''}${type === 'e' ? ' err' : ''}${stale ? ' stale' : ''}`} style={st}
        title={stale ? t('Value will update when opened in Excel') : cell?.f ? `=${cell.f}` : undefined}>
        {cf?.bar && <span className="xl-databar" aria-hidden="true" style={{ width: `calc(${(cf.bar.pct * 100).toFixed(1)}% - 4px)`, background: `linear-gradient(90deg, ${cf.bar.color}, color-mix(in srgb, ${cf.bar.color} 35%, #fff))` }} />}
        {wrap ? <span className="xl-wrap" style={{ WebkitLineClamp: linesThatFit(h, px) }}>{text}</span> : text}
      </div>
    )
  }

  const paintPane = (p: Pane): React.ReactNode => {
    const ox = p.fx ? 0 : fW + scroll.x, oy = p.fy ? 0 : fH + scroll.y
    const pl = gutW + (p.fx ? 0 : fW), pt = HEAD_H + (p.fy ? 0 : fH)
    const pw = p.fx ? fW : availW, ph = p.fy ? fH : availH
    const out: React.ReactNode[] = []
    if (sm.grid) {
      for (let r = p.rows[0]; r <= p.rows[1]; r++) if (rowY[r + 1]! > rowY[r]!) out.push(<div key={`h${r}`} className="xl-gl" style={{ left: 0, width: pw, height: 1, top: rowY[r + 1]! - oy - 1 }} />)
      for (let c = p.cols[0]; c <= p.cols[1]; c++) if (colX[c + 1]! > colX[c]!) out.push(<div key={`v${c}`} className="xl-gl" style={{ top: 0, height: ph, width: 1, left: colX[c + 1]! - ox - 1 }} />)
    }
    for (let r = p.rows[0]; r <= p.rows[1]; r++) {
      const h = rowY[r + 1]! - rowY[r]!
      if (!h) continue
      for (let c = p.cols[0]; c <= p.cols[1]; c++) {
        const w = colX[c + 1]! - colX[c]!
        if (!w) continue
        const k = merges.k(r, c)
        if (merges.covered.has(k) || merges.origin.has(k)) continue
        const n = cellNode(r, c, colX[c]! - ox, rowY[r]! - oy, w, h, ox, undefined)
        if (n) out.push(n)
      }
    }
    for (const m of merges.list) { // a merged range is drawn once per pane it touches, so its text spans the frozen boundary
      if (m.e.r < p.rows[0] || m.s.r > p.rows[1] || m.e.c < p.cols[0] || m.s.c > p.cols[1]) continue
      const n = cellNode(m.s.r, m.s.c, colX[m.s.c]! - ox, rowY[m.s.r]! - oy, colX[m.e.c + 1]! - colX[m.s.c]!, rowY[m.e.r + 1]! - rowY[m.s.r]!, ox, m)
      if (n) out.push(n)
    }
    if (!editing) {
      const L = colX[range.c0]! - ox, R = colX[range.c1 + 1]! - ox, T = rowY[range.r0]! - oy, B = rowY[range.r1 + 1]! - oy
      const multi = range.r0 !== range.r1 || range.c0 !== range.c1
      if (multi) { // tint the range except the active cell
        const aL = colX[sel.c]! - ox, aR = colX[sel.c + 1]! - ox, aT = rowY[sel.r]! - oy, aB = rowY[sel.r + 1]! - oy
        const strip = (id: string, l: number, t: number, rr: number, bb: number) => (rr > l && bb > t ? <div key={id} className="xl-tint" style={{ left: l, top: t, width: rr - l, height: bb - t }} /> : null)
        out.push(strip('t1', L, T, R, aT), strip('t2', L, aB, R, B), strip('t3', L, aT, aL, aB), strip('t4', aR, aT, R, aB))
      }
      out.push(<div key="sel" className="xl-sel" style={{ left: L - 1, top: T - 1, width: R - L + 1, height: B - T + 1 }} />)
      if (multi) out.push(<div key="act" className="xl-act" style={{ left: colX[sel.c]! - ox, top: rowY[sel.r]! - oy, width: colX[sel.c + 1]! - colX[sel.c]! - 1, height: rowY[sel.r + 1]! - rowY[sel.r]! - 1 }} />)
    }
    return <div key={p.key} className="xl-pane" data-pane={p.key} style={{ left: pl, top: pt, width: pw, height: ph }}>{out}</div>
  }

  const headMenu = (k: 'row' | 'col', i: number, e: RMouseEvent) => {
    e.preventDefault()
    if (k === 'row') wholeRows(i, i); else wholeCols(i, i)
    setSel(k === 'row' ? { r: i, c: 0 } : { r: 0, c: i })
    if (!canEdit) return
    const items: MenuItem[] = k === 'row'
      ? [{ label: t('Insert row above'), onSelect: () => doInsertRow(i) }, { label: t('Insert row below'), onSelect: () => doInsertRow(i + 1) }, 'sep', { label: t('Delete row'), danger: true, onSelect: () => doDeleteRow(i) }]
      : [{ label: t('Insert column left'), onSelect: () => doInsertCol(i) }, { label: t('Insert column right'), onSelect: () => doInsertCol(i + 1) }, 'sep', { label: t('Delete column'), danger: true, onSelect: () => doDeleteCol(i) }]
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const onContextMenu = (e: RMouseEvent) => {
    if (!frame.current) return
    const h = hit(e.clientX, e.clientY)
    if (h.inCol && !h.inRow) headMenu('col', h.c, e)
    else if (h.inRow && !h.inCol) headMenu('row', h.r, e)
  }

  const headerNodes = () => {
    const out: React.ReactNode[] = []
    const inSel = (k: 'r' | 'c', i: number) => (k === 'r' ? i >= range.r0 && i <= range.r1 : i >= range.c0 && i <= range.c1)
    const colHead = (c: number, left: number) => <div key={`c${c}`} className={`xl-ch${kind === 'col' && inSel('c', c) ? ' on' : inSel('c', c) ? ' cur' : ''}`} style={{ left, width: colX[c + 1]! - colX[c]!, height: HEAD_H }}>{colName(c)}</div>
    const rowHead = (r: number, top: number) => <div key={`r${r}`} className={`xl-rh${kind === 'row' && inSel('r', r) ? ' on' : inSel('r', r) ? ' cur' : ''}`} style={{ top, height: rowY[r + 1]! - rowY[r]!, width: gutW }}>{r + 1}</div>
    const cf: React.ReactNode[] = [], cb: React.ReactNode[] = [], rf: React.ReactNode[] = [], rb: React.ReactNode[] = []
    for (let c = 0; c < fc; c++) if (colX[c + 1]! > colX[c]!) cf.push(colHead(c, colX[c]!))
    for (let c = wc.first; c <= wc.last; c++) if (colX[c + 1]! > colX[c]!) cb.push(colHead(c, colX[c]! - fW - scroll.x))
    for (let r = 0; r < fr; r++) if (rowY[r + 1]! > rowY[r]!) rf.push(rowHead(r, rowY[r]!))
    for (let r = wr.first; r <= wr.last; r++) if (rowY[r + 1]! > rowY[r]!) rb.push(rowHead(r, rowY[r]! - fH - scroll.y))
    if (fc > 0) out.push(<div key="cf" className="xl-hpane" style={{ left: gutW, top: 0, width: fW, height: HEAD_H }}>{cf}</div>)
    out.push(<div key="cb" className="xl-hpane" style={{ left: gutW + fW, top: 0, width: availW, height: HEAD_H }}>{cb}</div>)
    if (fr > 0) out.push(<div key="rf" className="xl-hpane" style={{ left: 0, top: HEAD_H, width: gutW, height: fH }}>{rf}</div>)
    out.push(<div key="rb" className="xl-hpane" style={{ left: 0, top: HEAD_H + fH, width: gutW, height: availH }}>{rb}</div>)
    return out
  }

  const cur = src.get(sel.r, sel.c)
  const barText = editing ? editing.text : raw(sel.r, sel.c)
  const multi = range.r0 !== range.r1 || range.c0 !== range.c1
  const refText = multi ? `${addr(range.r0, range.c0)}:${addr(Math.min(range.r1, rows - 1), range.c1)}` : addr(sel.r, sel.c)
  const visibleSheets = model.sheets.filter((s) => !s.hidden)
  const sheetIdx = visibleSheets.findIndex((s) => s.name === active)
  const draw = sm.drawings && (sm.drawings.charts || sm.drawings.images) ? sm.drawings : null
  const drawText = draw ? [draw.charts ? tn(draw.charts, '{n} chart', '{n} charts') : '', draw.images ? tn(draw.images, '{n} image', '{n} images') : ''].filter(Boolean).join(t(' and ')) : ''
  const printed = mode === 'printed' && exact === 'ready'
  const bigLoading = !!sm.big && !sm.big.done

  const gotoName = (t: string) => {
    setNameText(null)
    const m = /^\s*\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?\s*$/.exec(t)
    if (!m) return
    const a = XLSX.utils.decode_cell(`${m[1]!.toUpperCase()}${m[2]}`), b = m[3] ? XLSX.utils.decode_cell(`${m[3].toUpperCase()}${m[4]}`) : a
    if (a.r >= rows || a.c >= cols) return
    setSel({ r: a.r, c: a.c }); setExt(b.r === a.r && b.c === a.c ? null : { r: Math.min(b.r, rows - 1), c: Math.min(b.c, cols - 1) }); setKind(null)
    ensureVisible(a.r, a.c)
    frame.current?.focus({ preventScroll: true })
  }

  const left = <>
    {exact === 'ready' && <SegmentedControl label={t('View')} value={mode} options={[{ value: 'grid', label: t('Grid') }, { value: 'printed', label: t('As printed'), tip: 'View as printed: the page layout, with charts and images' }]} onChange={setMode} />}
    {printed && sp.status === 'loading' && <span className="hint office-rendering" role="status"><Spinner label={t('Rendering printed pages')} /> {t('Rendering printed pages…')}</span>}
    {printed && sp.status === 'failed' && <span className="hint" role="status">{t('Printed view unavailable')}</span>}
    {printed && session.dirty && <span className="hint" role="status">{t('Showing the saved file')}</span>}
    {!printed && canEdit && (
      <span className="xl-tools">
        <Button size="sm" variant="ghost" onClick={() => doInsertRow(sel.r)}>{t('+ Row')}</Button>
        <Button size="sm" variant="ghost" onClick={() => doDeleteRow(sel.r)}>{t('− Row')}</Button>
        <Button size="sm" variant="ghost" onClick={() => doInsertCol(sel.c)}>{t('+ Column')}</Button>
        <Button size="sm" variant="ghost" onClick={() => doDeleteCol(sel.c)}>{t('− Column')}</Button>
      </span>
    )}
  </>
  const goPage = (n: number) => printedBox.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: 'start' })
  const indicator = printed
    ? (sp.doc && <>
        <Button type="button" variant="ghost" size="sm" className="icon" aria-label={t('Previous page')} tip="Previous page" disabled={page <= 1} onClick={() => goPage(page - 1)}><Icon name="chevronLeft" size={14} /></Button>
        <span className="hint tnum" role="status" aria-live="polite" aria-label={`Page ${page} of ${sp.doc.numPages}`}>{t('Page {page} of {numPages}', { page, numPages: sp.doc.numPages })}</span>
        <Button type="button" variant="ghost" size="sm" className="icon" aria-label={t('Next page')} tip="Next page" disabled={page >= sp.doc.numPages} onClick={() => goPage(page + 1)}><Icon name="chevron" size={14} /></Button>
      </>)
    : visibleSheets.length > 1 && <>
        <Button type="button" variant="ghost" size="sm" className="icon" aria-label={t('Previous sheet')} tip="Previous sheet (Ctrl+PageUp)" disabled={sheetIdx <= 0} onClick={() => sheetStep(-1)}><Icon name="chevronLeft" size={14} /></Button>
        <span className="hint tnum" role="status" aria-live="polite" aria-label={`Sheet ${sheetIdx + 1} of ${visibleSheets.length}`}>{t('Sheet {v0} / {length}', { v0: sheetIdx + 1, length: visibleSheets.length })}</span>
        <Button type="button" variant="ghost" size="sm" className="icon" aria-label={t('Next sheet')} tip="Next sheet (Ctrl+PageDown)" disabled={sheetIdx >= visibleSheets.length - 1} onClick={() => sheetStep(1)}><Icon name="chevron" size={14} /></Button>
      </>

  return (
    <div className="xl-view" data-office="xlsx" data-view={printed ? 'printed' : 'grid'} data-state={bigLoading ? 'streaming' : 'ok'} data-zoom={zoom} data-open-ms={openMs} onKeyDown={onRootKey}>
      <OfficeToolbar label={t('Sheet tools')} left={left} indicator={indicator}
        zoom={printed ? { value: printZoom, onChange: setPrintZoom, min: 0.5, max: 2, step: 0.1 } : { value: zoom, onChange: setZoom, min: 0.5, max: 2, step: 0.1 }} />
      {draw && !printed && exact === 'ready' && (
        <div className="sheet-banner hint office-hint" role="note"><span className="grow">{t("This sheet has {what}, which the grid can't draw.", { what: drawText })}{' '}
          <Button type="button" size="sm" variant="ghost" onClick={() => setMode('printed')}>{t('View as printed')}</Button> {draw.charts + draw.images === 1 ? t('to see it.') : t('to see them.')}</span></div>
      )}
      {draw && !printed && exact === 'none' && <LibreOfficeHint text="Install LibreOffice to view charts and images" pkg="libreoffice-calc" />}
      {!printed && (
        <div className="xl-bar" role="toolbar" aria-label={t('Formula bar')}>
          {nameText === null
            ? <input className="xl-addr tnum" aria-label={t('Name box')} value={refText} spellCheck={false} onFocus={(e) => { setNameText(refText); e.currentTarget.select() }} onChange={() => {}} />
            : <input className="xl-addr tnum" aria-label={t('Name box')} value={nameText} autoFocus spellCheck={false} onChange={(e) => setNameText(e.target.value)}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') gotoName(nameText); else if (e.key === 'Escape') { setNameText(null); frame.current?.focus() } }} onBlur={() => setNameText(null)} />}
          <span className="xl-fx" aria-hidden="true">{t('fx')}</span>
          <input className="xl-fxin" aria-label={t('Formula bar')} value={barText} readOnly={!canEdit} spellCheck={false}
            placeholder={canEdit ? '' : t('View only')}
            onFocus={() => { if (canEdit && !editing) startEdit(raw(sel.r, sel.c), 'bar') }}
            onChange={(e) => setEditing((p) => (p ? { ...p, text: e.target.value } : { r: sel.r, c: sel.c, text: e.target.value, where: 'bar' }))}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit('down') } else if (e.key === 'Escape') { e.preventDefault(); cancelEdit() } }}
            onBlur={() => { if (editing?.where === 'bar') commit() }} />
          {cur?.f && model.stale.has(key(active, addr(sel.r, sel.c))) && <span className="hint xl-stale">{t('value pending')}</span>}
        </div>
      )}
      <div ref={box} className="xl-scroll" hidden={printed} onScroll={(e) => { const t = e.currentTarget; cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(() => { savedScroll.current = { x: t.scrollLeft, y: t.scrollTop }; setScroll({ x: t.scrollLeft, y: t.scrollTop }) }) }}>
        <div style={{ width: gutW + colX[cols]! + 1, height: HEAD_H + rowY[rows]! + 1 }}>
          <div ref={frame} className="xl-frame" style={{ width: view.w, height: view.h }} tabIndex={0} role="grid" aria-label={active} aria-rowcount={dims.rows} aria-colcount={dims.cols}
            onKeyDown={onKey} onMouseDown={onMouseDown} onDoubleClick={onDoubleClick} onContextMenu={onContextMenu} onCopy={onCopy}>
            {panes.map(paintPane)}
            {editing?.where === 'cell' && (
              <input className="xl-edit" autoFocus value={editing.text} spellCheck={false} aria-label={`Edit ${addr(editing.r, editing.c)}`}
                style={{ left: sx(editing.c), top: sy(editing.r), minWidth: colX[editing.c + 1]! - colX[editing.c]!, maxWidth: view.w - sx(editing.c), height: rowY[editing.r + 1]! - rowY[editing.r]! }}
                onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') { e.preventDefault(); commit(e.shiftKey ? 'none' : 'down') }
                  else if (e.key === 'Tab') { e.preventDefault(); commit('right') }
                  else if (e.key === 'Escape') { e.preventDefault(); cancelEdit() }
                }}
                onBlur={() => commit('none')} />
            )}
            {headerNodes()}
            <div className="xl-corner" style={{ width: gutW, height: HEAD_H }}><span className="xl-corner-tri" /></div>
          </div>
        </div>
      </div>
      {printed && (sp.doc && sp.aspect
        ? <SheetPrinted doc={sp.doc} aspect={sp.aspect} zoom={printZoom} onPage={setPage} boxRef={printedBox} />
        : <div className="xl-printed xl-printed-wait">{sp.status === 'failed' ? <span className="hint">{t('LibreOffice couldn\'t render this workbook. Switch back to Grid.')}</span> : <Skeleton lines={6} />}</div>)}
      <div className="xl-tabs" role="tablist" aria-label={t('Sheets')}>
        {visibleSheets.map((s) => renaming?.from === s.name
          ? <span key={s.name} className="xl-tab-edit"><input autoFocus value={renaming.text} aria-label={t('Sheet name')} aria-invalid={!!renaming.err} title={renaming.err} onChange={(e) => setRenaming({ ...renaming, text: e.target.value, err: undefined })}
              onKeyDown={(e) => { if (e.key === 'Enter') void finishRename(); else if (e.key === 'Escape') setRenaming(null) }} onBlur={() => void finishRename()} />{renaming.err && <span className="error-text">{renaming.err}</span>}</span>
          : <button key={s.name} type="button" role="tab" aria-selected={s.name === active} className={`xl-tab${s.name === active ? ' on' : ''}`} data-tab-color={s.tab} style={s.tab ? ({ '--tabc': s.tab } as CSSProperties) : undefined} onClick={() => setActive(s.name)}
              onDoubleClick={() => { if (canEdit) setRenaming({ from: s.name, text: s.name }) }}
              onContextMenu={(e) => { e.preventDefault(); if (!canEdit) return; setActive(s.name); setMenu({ x: e.clientX, y: e.clientY, items: [{ label: t('Rename sheet'), onSelect: () => setRenaming({ from: s.name, text: s.name }) }, { label: t('Delete sheet'), danger: true, onSelect: () => void doDeleteSheet(s.name) }] }) }}>{s.name}</button>)}
        {canEdit && <Button size="sm" variant="ghost" aria-label={t('Add sheet')} onClick={doAddSheet}>+</Button>}
      </div>
      <div className="xl-foot hint" role="note">
        <span className="xl-note">
          <span className="tnum">{t('{v0} rows × {v1} columns', { v0: dims.rows.toLocaleString(localeTag()), v1: dims.cols.toLocaleString(localeTag()) })}</span>
          {bigLoading && <span className="tnum"> {t(' · reading rows… {v0}', { v0: sm.big!.rowsRead.toLocaleString(localeTag()) })}</span>}
          {' · '}
          <span className="xl-note-text">{sm.big ? t('Large sheet: view only.') : !model.editable ? t('This file type opens view-only. Use Open in default app to edit it.') : !editable ? t('View only.') : model.structural ? t('This save will rewrite the workbook: styling, charts and images may be simplified.') : t('Cell edits are saved into the original file, so styling, charts and images are kept. Formulas recalculate here and again when opened in Excel.')}</span>
        </span>
        {!printed && stats && stats.count > 0 && (
          <span className="xl-stats tnum" role="status" aria-label={t('Selection summary')} data-stats>
            {stats.numeric > 0 && stats.avg !== null && <span>{t('Average: {v0}', { v0: fmtStat(stats.avg) })}</span>}
            <span>{t('Count: {v0}', { v0: stats.numeric > 0 ? stats.numeric : stats.count })}</span>
            {stats.numeric > 0 && <span>{t('Sum: {v0}', { v0: fmtStat(stats.sum) })}</span>}
          </span>
        )}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}
