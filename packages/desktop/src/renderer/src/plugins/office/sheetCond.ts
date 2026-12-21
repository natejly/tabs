import { colorOf, DEFAULT_THEME } from './sheetColor'
import type { Dxf } from './sheetStyles'
import { parseXml } from './xml'
import { SHEET_BAR } from '../../lib/artColors'

export interface CfRange { r0: number; c0: number; r1: number; c1: number }
export interface Cfvo { type: string; val?: string }
export interface CfRule {
  type: string
  priority: number
  stop: boolean
  dxfId?: number
  operator?: string
  text?: string
  formulas: string[]
  rank?: number; percent?: boolean; bottom?: boolean
  above?: boolean; equalAverage?: boolean
  cfvos: Cfvo[]
  colors: string[]
}
export interface CfBlock { ranges: CfRange[]; rules: CfRule[] }

const colNum = (s: string) => { let n = 0; for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }
/** "A1:C9", "B:B", "3:5", "D7" as zero-based ranges (a whole column or row is open-ended). */
export function parseRange(ref: string): CfRange | null {
  const m = /^\$?([A-Z]*)\$?(\d*)(?::\$?([A-Z]*)\$?(\d*))?$/.exec(ref.trim())
  if (!m || (!m[1] && !m[2])) return null
  const c0 = m[1] ? colNum(m[1]) : 0, r0 = m[2] ? Number(m[2]) - 1 : 0
  const c1 = m[3] !== undefined ? (m[3] ? colNum(m[3]) : 16383) : m[1] ? c0 : 16383
  const r1 = m[4] !== undefined ? (m[4] ? Number(m[4]) - 1 : 1_048_575) : m[2] ? r0 : 1_048_575
  return { r0: Math.min(r0, r1), c0: Math.min(c0, c1), r1: Math.max(r0, r1), c1: Math.max(c0, c1) }
}

const kids = (e: Element | undefined, name: string): Element[] => (e ? Array.from(e.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).localName === name) : [])

/** Every `<conditionalFormatting>` of a sheet part. */
export function parseCf(xml: string, theme: string[] = DEFAULT_THEME): CfBlock[] {
  const out: CfBlock[] = []
  for (const m of xml.matchAll(/<conditionalFormatting\b[\s\S]*?<\/conditionalFormatting>/g)) {
    let el: Element | undefined
    try { el = parseXml(m[0]).documentElement ?? undefined } catch { continue }
    if (!el) continue
    const ranges = (el.getAttribute('sqref') ?? '').split(/\s+/).map(parseRange).filter((r): r is CfRange => !!r)
    const rules: CfRule[] = kids(el, 'cfRule').map((r) => {
      const cs = kids(r, 'colorScale')[0], db = kids(r, 'dataBar')[0]
      const holder = cs ?? db
      const dx = r.getAttribute('dxfId')
      return {
        type: r.getAttribute('type') ?? '',
        priority: Number(r.getAttribute('priority') ?? 0),
        stop: r.getAttribute('stopIfTrue') === '1',
        ...(dx !== null && dx !== '' ? { dxfId: Number(dx) } : {}),
        operator: r.getAttribute('operator') ?? undefined,
        text: r.getAttribute('text') ?? undefined,
        formulas: kids(r, 'formula').map((f) => f.textContent ?? ''),
        rank: r.hasAttribute('rank') ? Number(r.getAttribute('rank')) : undefined,
        percent: r.getAttribute('percent') === '1',
        bottom: r.getAttribute('bottom') === '1',
        above: r.getAttribute('aboveAverage') !== '0',
        equalAverage: r.getAttribute('equalAverage') === '1',
        cfvos: kids(holder, 'cfvo').map((v) => ({ type: v.getAttribute('type') ?? 'num', val: v.getAttribute('val') ?? undefined })),
        colors: kids(holder, 'color').map((c) => colorOf(c, theme) ?? SHEET_BAR),
      }
    })
    if (ranges.length && rules.length) out.push({ ranges, rules })
  }
  return out
}

/** What the engine needs to know about a cell. */
export interface CfCell { n?: number; s?: string; blank: boolean; err?: boolean }
export interface CfEnv {
  /** Used extent: rules over whole columns or rows are clipped to it. */
  rows: number; cols: number
  cell(r: number, c: number): CfCell
  /** Visit the non-blank cells of a range. */
  each(r0: number, c0: number, r1: number, c1: number, cb: (r: number, c: number, v: CfCell) => void): void
}
export interface CfResult extends Dxf { bar?: { pct: number; color: string } }

const rgbOf = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] as const
const mix = (a: string, b: string, t: number) => {
  const x = rgbOf(a), y = rgbOf(b)
  return '#' + [0, 1, 2].map((i) => Math.round(x[i]! + (y[i]! - x[i]!) * t).toString(16).padStart(2, '0')).join('')
}
/** Excel's PERCENTILE (inclusive) over an ascending array. */
export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  const k = (sorted.length - 1) * Math.max(0, Math.min(1, p / 100)), f = Math.floor(k), c = Math.ceil(k)
  return sorted[f]! + (sorted[c]! - sorted[f]!) * (k - f)
}

interface Stats { sorted: number[]; min: number; max: number; avg: number; dupes: Map<string, number> }
const lit = (f: string | undefined): number | string | undefined => {
  if (f === undefined) return undefined
  const t = f.trim()
  if (/^".*"$/.test(t)) return t.slice(1, -1).replace(/""/g, '"')
  const n = Number(t)
  return t !== '' && Number.isFinite(n) ? n : undefined
}

/** Evaluates a sheet's conditional formats for one cell at a time (the grid asks only for the cells it draws; per-rule statistics are computed once, on first use). */
export class CfEngine {
  private stats = new Map<CfBlock, Stats>()
  private rules: { block: CfBlock; rule: CfRule }[]
  constructor(blocks: CfBlock[], private dxfs: Dxf[], private env: CfEnv) {
    this.rules = blocks.flatMap((block) => block.rules.map((rule) => ({ block, rule }))).sort((a, b) => a.rule.priority - b.rule.priority)
  }
  get empty() { return this.rules.length === 0 }
  /** Drop cached statistics (a cell changed). */
  reset() { this.stats.clear() }

  private covers(b: CfBlock, r: number, c: number) { return b.ranges.some((g) => r >= g.r0 && r <= g.r1 && c >= g.c0 && c <= g.c1) }
  private statsOf(b: CfBlock): Stats {
    let s = this.stats.get(b)
    if (s) return s
    const nums: number[] = [], dupes = new Map<string, number>()
    let sum = 0
    for (const g of b.ranges) this.env.each(g.r0, g.c0, Math.min(g.r1, this.env.rows - 1), Math.min(g.c1, this.env.cols - 1), (_r, _c, v) => {
      if (v.n !== undefined) { nums.push(v.n); sum += v.n }
      const k = v.n !== undefined ? `n${v.n}` : `s${(v.s ?? '').toLowerCase()}`
      dupes.set(k, (dupes.get(k) ?? 0) + 1)
    })
    nums.sort((a, z) => a - z)
    s = { sorted: nums, min: nums[0] ?? 0, max: nums[nums.length - 1] ?? 0, avg: nums.length ? sum / nums.length : 0, dupes }
    this.stats.set(b, s)
    return s
  }
  private resolve(s: Stats, v: Cfvo): number {
    const x = v.val === undefined ? NaN : Number(v.val)
    switch (v.type) {
      case 'min': return s.min
      case 'max': return s.max
      case 'percent': return s.min + ((s.max - s.min) * (Number.isFinite(x) ? x : 0)) / 100
      case 'percentile': return percentile(s.sorted, Number.isFinite(x) ? x : 0)
      default: return Number.isFinite(x) ? x : s.min
    }
  }

  /** The extra look conditional formats give a cell, or undefined. */
  at(r: number, c: number): CfResult | undefined {
    if (!this.rules.length) return undefined
    let out: CfResult | undefined
    const take = (d: Dxf | CfResult) => {
      out ??= {}
      const src = d as Record<string, unknown>, dst = out as Record<string, unknown>
      for (const k of Object.keys(src)) if (dst[k] === undefined) dst[k] = src[k]
    }
    let v: CfCell | undefined
    for (const { block, rule } of this.rules) {
      if (!this.covers(block, r, c)) continue
      v ??= this.env.cell(r, c)
      let hit = false
      switch (rule.type) {
        case 'colorScale': {
          if (v.n === undefined) break
          const st = this.statsOf(block), cols = rule.colors
          if (cols.length < 2 || st.sorted.length === 0) break
          const stops = rule.cfvos.map((o) => this.resolve(st, o))
          let color: string
          if (v.n <= stops[0]!) color = cols[0]!
          else if (v.n >= stops[stops.length - 1]!) color = cols[cols.length - 1]!
          else {
            let i = 0
            while (i < stops.length - 2 && v.n > stops[i + 1]!) i++
            const lo = stops[i]!, hi = stops[i + 1]!
            color = mix(cols[i]!, cols[i + 1]!, hi === lo ? 0 : (v.n - lo) / (hi - lo))
          }
          take({ fill: color })
          break
        }
        case 'dataBar': {
          if (v.n === undefined) break
          const st = this.statsOf(block)
          const lo = rule.cfvos[0] ? this.resolve(st, rule.cfvos[0]) : st.min, hi = rule.cfvos[1] ? this.resolve(st, rule.cfvos[1]) : st.max
          const pct = hi === lo ? 1 : Math.max(0, Math.min(1, (v.n - lo) / (hi - lo)))
          take({ bar: { pct: 0.1 + pct * 0.8, color: rule.colors[0] ?? SHEET_BAR } })
          break
        }
        case 'cellIs': {
          const a = lit(rule.formulas[0]), b = lit(rule.formulas[1])
          if (a === undefined) break
          const cmp = (x: number | string | undefined, y: number | string): number | null => {
            if (x === undefined) return null
            if (typeof x === 'number' && typeof y === 'number') return x - y
            if (typeof x === 'string' && typeof y === 'string') return x.toLowerCase() < y.toLowerCase() ? -1 : x.toLowerCase() > y.toLowerCase() ? 1 : 0
            return null
          }
          const val = v.n ?? (v.blank ? undefined : v.s)
          const ca = cmp(val, a), cb = b === undefined ? null : cmp(val, b)
          if (ca === null) { hit = rule.operator === 'notEqual' && !v.blank; break }
          switch (rule.operator) {
            case 'lessThan': hit = ca < 0; break
            case 'lessThanOrEqual': hit = ca <= 0; break
            case 'equal': hit = ca === 0; break
            case 'notEqual': hit = ca !== 0; break
            case 'greaterThanOrEqual': hit = ca >= 0; break
            case 'greaterThan': hit = ca > 0; break
            case 'between': hit = cb !== null && ca >= 0 && cb <= 0; break
            case 'notBetween': hit = cb !== null && (ca < 0 || cb > 0); break
          }
          break
        }
        case 'containsText': case 'notContainsText': case 'beginsWith': case 'endsWith': {
          const t = (rule.text ?? '').toLowerCase(), s = (v.s ?? (v.n !== undefined ? String(v.n) : '')).toLowerCase()
          if (!t) break
          hit = rule.type === 'containsText' ? s.includes(t) : rule.type === 'notContainsText' ? !s.includes(t) : rule.type === 'beginsWith' ? s.startsWith(t) : s.endsWith(t)
          break
        }
        case 'top10': {
          if (v.n === undefined) break
          const st = this.statsOf(block), n = st.sorted.length
          const k = Math.max(1, rule.percent ? Math.floor((n * (rule.rank ?? 10)) / 100) : rule.rank ?? 10)
          hit = rule.bottom ? v.n <= st.sorted[Math.min(k, n) - 1]! : v.n >= st.sorted[Math.max(0, n - k)]!
          break
        }
        case 'aboveAverage': {
          if (v.n === undefined) break
          const st = this.statsOf(block)
          hit = rule.above ? (rule.equalAverage ? v.n >= st.avg : v.n > st.avg) : rule.equalAverage ? v.n <= st.avg : v.n < st.avg
          break
        }
        case 'duplicateValues': case 'uniqueValues': {
          if (v.blank) break
          const k = v.n !== undefined ? `n${v.n}` : `s${(v.s ?? '').toLowerCase()}`
          const n = this.statsOf(block).dupes.get(k) ?? 0
          hit = rule.type === 'duplicateValues' ? n > 1 : n === 1
          break
        }
        case 'containsBlanks': hit = v.blank; break
        case 'notContainsBlanks': hit = !v.blank; break
        case 'containsErrors': hit = !!v.err; break
        case 'notContainsErrors': hit = !v.err; break
        default: break // expression rules need the formula engine against relative references: not evaluated
      }
      if (hit && rule.dxfId !== undefined && this.dxfs[rule.dxfId]) take(this.dxfs[rule.dxfId]!)
      if (hit && rule.stop) break
    }
    return out
  }
}
