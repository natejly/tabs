import { MAX_TABLE_ROWS, partialJsonString, type ToolInputEvent } from '@grokbot/protocol'
// Pure logic for the genui renderer (no React, no DOM): state seeding, binding coercion, send payloads, data hygiene.
export type Vars = Record<string, unknown>

/** Null-prototype object, so a `$__proto__` var or key is just data. */
export const bag = (): Vars => Object.create(null) as Vars

const MAX_CLEAN_NODES = 100_000
/**
 * Copies untrusted data (the Bot's `data`, saved owner state): drops `__proto__`, and defuses objects shaped like a
 * parse-tree element (`k: 'El'`) so data can never become a component. Bounded in depth and size.
 */
export function cleanData(v: unknown, budget = { n: MAX_CLEAN_NODES }, depth = 0): unknown {
  if (v === null || typeof v !== 'object') return typeof v === 'function' || typeof v === 'symbol' ? null : v
  if (--budget.n < 0 || depth > 32) return null
  if (Array.isArray(v)) return v.map((x) => cleanData(x, budget, depth + 1))
  const o = bag()
  for (const [k, x] of Object.entries(v)) {
    if (k === '__proto__') continue
    o[k] = k === 'k' && x === 'El' ? 'El_' : cleanData(x, budget, depth + 1)
  }
  return o
}

const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)

/**
 * Current `$var` values: the declared defaults, overridden by each layer (saved owner state, then edits).
 * Only declared names survive (a spec change that drops a var drops its saved value), and a layer value is
 * ignored when its type no longer matches a non-null default.
 */
export function seedState(declared: Vars, ...layers: (Vars | null | undefined)[]): Vars {
  const out = bag()
  for (const k of Object.keys(declared)) out[k] = declared[k]
  for (const layer of layers) {
    if (!layer) continue
    for (const k of Object.keys(declared)) {
      if (!Object.hasOwn(layer, k)) continue
      const d = declared[k], x = cleanData(layer[k])
      if (d === null || d === undefined || kind(d) === kind(x)) out[k] = x
    }
  }
  return out
}

export type BindKind = 'text' | 'number' | 'date' | 'bool' | 'select'
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** What a control writes into its `$var`: NumberInput a number (null when empty), DatePicker YYYY-MM-DD or '', Checkbox a boolean. */
export function coerceBind(kind: BindKind, raw: unknown, o: { min?: number; max?: number } = {}): unknown {
  switch (kind) {
    case 'number': {
      if (raw === '' || raw === null || raw === undefined) return null
      let n = typeof raw === 'number' ? raw : Number(raw)
      if (!Number.isFinite(n)) return null
      if (typeof o.min === 'number') n = Math.max(o.min, n)
      if (typeof o.max === 'number') n = Math.min(o.max, n)
      return n
    }
    case 'date': {
      const m = typeof raw === 'string' ? DAY.exec(raw) : null
      if (!m) return ''
      const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!))
      return d.getUTCFullYear() === +m[1]! && d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]! ? raw : ''
    }
    case 'bool': return raw === true || raw === 'true' || raw === 1
    default: return raw === null || raw === undefined ? '' : String(raw)
  }
}

export const MAX_LABEL = 2048
/**
 * Body for POST /api/genui/:id/send. `context` is what the button's @ToAssistant evaluated (the vars it named);
 * nothing else from the UI state is added. Only an own-property plain object is sent as `state`.
 */
export function sendPayload(send: { label: string; context: unknown }): { label: string; state?: Vars } {
  const label = send.label.slice(0, MAX_LABEL)
  const c = send.context
  if (c === null || c === undefined) return { label }
  const state = bag()
  if (typeof c === 'object' && !Array.isArray(c)) { for (const [k, v] of Object.entries(c)) if (k !== '__proto__') state[k] = cleanData(v) }
  else state.value = cleanData(c)
  return { label, state }
}

/** A non-empty string for display from any evaluated value. */
export const show = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

// ======================= data components =======================

const own = (o: unknown, k: string): unknown => (o !== null && typeof o === 'object' && Object.hasOwn(o, k) ? (o as Vars)[k] : null)

// ---- numbers ----
/** 1234.5 -> "1,234.5". `format`: integer | decimal (2 places) | currency (USD, 2 places) | percent (0.256 -> 25.6%). */
export function fmtNumber(v: unknown, format?: unknown): string {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) return show(v)
  switch (format) {
    case 'integer': return Math.round(n).toLocaleString('en-US')
    case 'decimal': return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    case 'currency': return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    case 'percent': return (n * 100).toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%'
    default: return n.toLocaleString('en-US', { maximumFractionDigits: 6 })
  }
}
const fmtDate = (v: unknown): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(show(v))
  return m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' }) : show(v)
}

// ---- table ----
export type ColType = 'string' | 'number' | 'date'
export interface Col { key: string; label: string; type: ColType; format?: string }
export const normCols = (raw: unknown): Col[] =>
  (Array.isArray(raw) ? raw : []).slice(0, 30).flatMap((c): Col[] => {
    const key = own(c, 'key')
    if (typeof key !== 'string') return []
    const t = own(c, 'type'), f = own(c, 'format')
    return [{ key, label: show(own(c, 'label') ?? key), type: t === 'number' || t === 'date' ? t : 'string', ...(typeof f === 'string' ? { format: f } : {}) }]
  })
export const cellText = (row: unknown, c: Col): string => {
  const v = own(row, c.key)
  return v === null || v === undefined ? '' : c.type === 'number' ? fmtNumber(v, c.format) : c.type === 'date' ? fmtDate(v) : show(v)
}
export type Sort = { key: string; dir: 'asc' | 'desc' } | null
/** Header click cycle: asc, desc, none. */
export const nextSort = (cur: Sort, key: string): Sort => (cur?.key !== key ? { key, dir: 'asc' } : cur.dir === 'asc' ? { key, dir: 'desc' } : null)
export const FILTER_MIN_ROWS = 8

const cmpVal = (a: unknown, b: unknown, t: ColType): number => {
  if (t === 'number') return Number(a) - Number(b)
  return show(a) < show(b) ? -1 : show(a) > show(b) ? 1 : 0 // ISO dates sort as text
}
/** Rows to draw: cap at MAX_TABLE_ROWS first (so work is bounded), then filter (case-insensitive over shown text), then sort (empties last). */
export function tableView(rowsIn: unknown, cols: Col[], sort: Sort, filter: string): { rows: unknown[]; total: number; capped: boolean } {
  const all = (Array.isArray(rowsIn) ? rowsIn : []).filter((r) => r !== null && typeof r === 'object')
  const capped = all.length > MAX_TABLE_ROWS
  let rows = all.slice(0, MAX_TABLE_ROWS)
  const q = filter.trim().toLowerCase()
  if (q) rows = rows.filter((r) => cols.some((c) => cellText(r, c).toLowerCase().includes(q)))
  const col = sort && cols.find((c) => c.key === sort.key)
  if (sort && col) {
    const empty = (v: unknown) => v === null || v === undefined || v === '' || (col.type === 'number' && !Number.isFinite(Number(v)))
    rows = [...rows].sort((a, b) => {
      const x = own(a, col.key), y = own(b, col.key)
      if (empty(x) || empty(y)) return empty(x) ? (empty(y) ? 0 : 1) : -1
      return cmpVal(x, y, col.type) * (sort.dir === 'asc' ? 1 : -1)
    })
  }
  return { rows, total: all.length, capped }
}

// ---- chart ----
const niceNum = (x: number, round: boolean): number => {
  const e = Math.floor(Math.log10(x)), f = x / 10 ** e
  const n = round ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10
  return n * 10 ** e
}
/** Axis with round tick values covering [min, max]. */
export function niceScale(min: number, max: number, count = 5): { lo: number; hi: number; step: number; ticks: number[] } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1 }
  if (min > max) [min, max] = [max, min]
  if (min === max) { if (min === 0) max = 1; else { const d = Math.abs(min) / 2; min -= d; max += d } }
  const step = niceNum(niceNum(max - min, false) / Math.max(1, count - 1), true)
  const lo = Math.floor(min / step + 1e-9) * step, hi = Math.ceil(max / step - 1e-9) * step
  const ticks: number[] = []
  for (let v = lo, i = 0; v <= hi + step / 2 && i < 100; v = lo + ++i * step) ticks.push(Number(v.toPrecision(12)))
  return { lo: ticks[0]!, hi: ticks.at(-1)!, step, ticks }
}
export const fmtTick = (v: number): string => v.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 })

export interface Series { name: string; values: (number | null)[] }
export const MAX_SERIES = 8
export const MAX_LABELS = 60
export function normSeries(labelsIn: unknown, seriesIn: unknown): { labels: string[]; series: Series[] } {
  const labels = (Array.isArray(labelsIn) ? labelsIn : []).slice(0, MAX_LABELS).map(show)
  const series = (Array.isArray(seriesIn) ? seriesIn : []).slice(0, MAX_SERIES).map((s, i): Series => {
    const vals = own(s, 'values')
    return { name: show(own(s, 'name') ?? `Series ${i + 1}`), values: labels.map((_, j) => { const v = Array.isArray(vals) ? vals[j] : null; return typeof v === 'number' && Number.isFinite(v) ? v : null }) }
  })
  return { labels, series }
}

export interface Plot { w: number; h: number; l: number; r: number; t: number; b: number }
export const PLOT: Plot = { w: 480, h: 260, l: 48, r: 12, t: 12, b: 30 }
const domain = (series: Series[], zero: boolean) => {
  const v = series.flatMap((s) => s.values).filter((x): x is number => x !== null)
  return niceScale(Math.min(...(zero ? [0, ...v] : v.length ? v : [0])), Math.max(...(zero ? [0, ...v] : v.length ? v : [1])))
}
const yOf = (p: Plot, sc: { lo: number; hi: number }) => (v: number) => p.t + ((sc.hi - v) / (sc.hi - sc.lo)) * (p.h - p.t - p.b)

export interface Bar { x: number; y: number; w: number; h: number; s: number; i: number; v: number }
export function barGeometry(labels: string[], series: Series[], p: Plot = PLOT) {
  const sc = domain(series, true), y = yOf(p, sc), pw = p.w - p.l - p.r, band = pw / Math.max(1, labels.length), inner = band * 0.8
  const bw = inner / Math.max(1, series.length), bars: Bar[] = []
  series.forEach((s, si) => s.values.forEach((v, i) => {
    if (v === null) return
    const y0 = y(0), y1 = y(v)
    bars.push({ x: p.l + i * band + (band - inner) / 2 + si * bw, y: Math.min(y0, y1), w: bw, h: Math.abs(y0 - y1), s: si, i, v })
  }))
  return { bars, scale: sc, y, band, bandX: (i: number) => p.l + (i + 0.5) * band }
}
export function lineGeometry(labels: string[], series: Series[], p: Plot = PLOT) {
  const sc = domain(series, false), y = yOf(p, sc), pw = p.w - p.l - p.r, band = pw / Math.max(1, labels.length)
  const x = (i: number) => p.l + (i + 0.5) * band
  const r2 = (n: number) => Math.round(n * 100) / 100
  const lines = series.map((s, si) => {
    let d = '', pen = false
    const pts = s.values.flatMap((v, i) => (v === null ? [] : [{ x: x(i), y: y(v), i, v }]))
    s.values.forEach((v, i) => { if (v === null) pen = false; else { d += `${pen ? 'L' : 'M'}${r2(x(i))} ${r2(y(v))}`; pen = true } })
    return { s: si, d, pts }
  })
  return { lines, scale: sc, y, bandX: x }
}
export interface Slice { i: number; v: number; frac: number; d: string; full: boolean }
/** Pie slices from the first series' positive values, starting at 12 o'clock, clockwise. */
export function pieGeometry(values: (number | null)[], cx: number, cy: number, r: number): Slice[] {
  const pos = values.map((v) => (v !== null && v > 0 ? v : 0)), total = pos.reduce((a, b) => a + b, 0)
  if (total <= 0) return []
  const pt = (a: number) => `${Math.round((cx + r * Math.sin(a)) * 100) / 100} ${Math.round((cy - r * Math.cos(a)) * 100) / 100}`
  let a0 = 0
  return pos.flatMap((v, i) => {
    if (!v) return []
    const frac = v / total, a1 = a0 + frac * 2 * Math.PI
    const full = frac > 0.9999
    const d = full ? '' : `M${cx} ${cy}L${pt(a0)}A${r} ${r} 0 ${frac > 0.5 ? 1 : 0} 1 ${pt(a1)}Z`
    a0 = a1
    return [{ i, v, frac, d, full }]
  })
}

// ---- math ----
/** Passed to every KaTeX call: no \href/\url, unknown commands render as source, nothing throws. */
export const KATEX_OPTS = Object.freeze({ trust: false, strict: 'ignore', throwOnError: false, output: 'htmlAndMathml', displayMode: true } as const)
export const MAX_TEX = 2000
/** KaTeX writes its own DOM into `el`; our code never builds markup from the formula. */
export function drawMath(katex: { render(tex: string, el: HTMLElement, o: object): void }, tex: string, el: HTMLElement): void {
  katex.render(tex.slice(0, MAX_TEX), el, { ...KATEX_OPTS })
}

// ======================= links and images =======================

export const MAX_URL = 2048
/**
 * The only URLs a UI may open: plain https (no http, mailto, javascript, data, file; no user:pass@), at most 2048 chars.
 * Returns the normalised URL, or null. Opening still needs an explicit click and main's openExternalSafe.
 */
export function safeLink(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > MAX_URL) return null
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname !== '' && !u.username && !u.password ? u.href : null
  } catch { return null }
}
export const linkHost = (url: string): string => new URL(url).hostname

/** File-store ids only (uuids: no URL, scheme, slash, dot or path; anything else is never fetched). */
export const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isFileId = (v: unknown): v is string => typeof v === 'string' && FILE_ID.test(v)
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export const isImageType = (t: unknown): boolean => typeof t === 'string' && (IMAGE_TYPES as readonly string[]).includes(t)

// ======================= live streaming card =======================
export interface Live { toolUseId: string; name: string; input: string; done?: boolean }
export type LiveAction = { t: 'input'; ev: ToolInputEvent } | { t: 'clear' }
/**
 * In-flight ui_render inputs. A new tool use replaces an older one of the same name (a retry). `done` only flags the entry:
 * the card stays until the final artifact arrives or the turn ends ('clear'), so there is no gap between the two cards.
 */
export function liveReduce(s: Live[], a: LiveAction): Live[] {
  if (a.t === 'clear') return s.length ? [] : s
  const e = a.ev
  if (e.name !== 'ui_render') return s
  const cur = s.find((x) => x.toolUseId === e.toolUseId)
  if (cur && cur.input.length > e.input.length && !e.done) return s // an out-of-order older chunk
  const next: Live = { toolUseId: e.toolUseId, name: e.name, input: e.input, ...(e.done ? { done: true } : {}) }
  return [...s.filter((x) => x.name !== e.name), next]
}
/** What the card can draw from the partial ui_render input so far. Never throws; `spec` only ever grows. */
export function liveUi(input: string): { title?: string; spec: string; data: unknown } {
  const title = partialJsonString(input, 'title'), spec = partialJsonString(input, 'spec') ?? ''
  let data: unknown = null
  try { const j = JSON.parse(input) as unknown; if (j && typeof j === 'object' && Object.hasOwn(j, 'data')) data = (j as { data: unknown }).data } catch { /* still streaming */ }
  return { title, spec, data }
}
