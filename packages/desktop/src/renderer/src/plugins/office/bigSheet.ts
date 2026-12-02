import type JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { drawingsOf, parseSheetFacts, type Look, type SheetExtras } from './sheetStyles'

// A sheet too big for SheetJS (millions of cell objects) is read straight from the sheet part's XML, streamed, into typed arrays:
// ~13 bytes per cell instead of ~200. Rows arrive in order, so the first screen paints from the first chunk while the rest is still being read.
// View only: formulas show their cached value and edits are not offered.

const decode = (s: string) => (s.indexOf('&') < 0 ? s : s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_m, e: string) => e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))))

/** xl/sharedStrings.xml as an array (rich-text runs joined, phonetic text dropped). */
export function parseSharedStrings(xml: string): string[] {
  const out: string[] = []
  for (const m of xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) {
    const body = (m[1] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
    let s = ''
    for (const t of body.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) s += t[1] ?? ''
    out.push(decode(s))
  }
  return out
}

const colNum = (s: string) => { let n = 0; for (let i = 0; i < s.length; i++) n = n * 26 + s.charCodeAt(i) - 64; return n - 1 }

export interface BigFacts extends Omit<SheetExtras, 'styleOf'> { }

interface Stream { on(ev: 'data', f: (c: string) => void): Stream; on(ev: 'error', f: (e: Error) => void): Stream; on(ev: 'end', f: () => void): Stream; pause(): void; resume(): void }
const K_NUM = 0, K_SST = 1, K_BOOL = 2, K_ERR = 3, K_STR = 4

export class BigSheet {
  /** Used extent, from `<dimension>` at first and then from what was read. */
  rows = 1; cols = 1
  facts: BigFacts | undefined
  merges: XLSX.Range[] = []
  /** Column widths and row heights in px that differ from the default (0 = hidden). */
  colInfo = new Map<number, number>()
  rowInfo = new Map<number, number>()
  done = false
  failed: string | undefined
  /** Bumped as rows arrive. */
  readonly listeners = new Set<() => void>()
  /** Resolves once the head is parsed and the first screenful of rows is in (or the sheet ended). */
  ready: Promise<void>
  loaded: Promise<void>

  private cap = 1 << 16
  private ccol = new Uint16Array(this.cap)
  private ckind = new Uint8Array(this.cap)
  private cnum = new Float64Array(this.cap)
  private csty = new Uint16Array(this.cap)
  private n = 0
  private rowStart = new Uint32Array(1024)
  private lastRow = -1
  private extra: string[] = []
  private buf = ''
  private inData = false
  private afterData = false
  private tail = ''
  private lastNotify = 0
  private resolveReady!: () => void

  constructor(zip: JSZip, part: string, private sst: string[], private looks: Look[], theme: string[], private firstRows = 150) {
    this.ready = new Promise((r) => { this.resolveReady = r })
    this.loaded = new Promise<void>((resolve) => {
      const finish = (err?: string) => { this.failed = err; this.done = true; this.resolveReady(); this.notify(true); resolve() }
      const file = zip.file(part)
      if (!file) return finish('missing sheet part')
      const stream = (file as unknown as { internalStream(t: 'string'): Stream }).internalStream('string')
      let sliceStart = performance.now()
      stream.on('data', (chunk: string) => {
        try { this.feed(chunk, theme) } catch (e) { stream.pause(); return finish((e as Error).message) }
        if (performance.now() - sliceStart > 14) { stream.pause(); setTimeout(() => { sliceStart = performance.now(); stream.resume() }, 0) }
      })
      stream.on('error', (e: Error) => finish(e.message))
      stream.on('end', () => {
        try { this.finishTail(zip, part, theme).then(() => finish(), () => finish()) } catch { finish() }
      })
      stream.resume()
    })
  }

  private notify(force = false) {
    const t = performance.now()
    if (!force && t - this.lastNotify < 180) return
    this.lastNotify = t
    for (const l of this.listeners) l()
  }

  private feed(chunk: string, theme: string[]) {
    if (this.afterData) { this.tail += chunk; return }
    this.buf += chunk
    if (!this.inData) {
      const i = this.buf.indexOf('<sheetData')
      if (i < 0) return
      const gt = this.buf.indexOf('>', i)
      if (gt < 0) return
      this.parseHead(this.buf.slice(0, i), theme)
      this.inData = true
      const selfClosed = this.buf[gt - 1] === '/'
      this.buf = this.buf.slice(gt + 1)
      if (selfClosed) { this.endData(); return }
    }
    const end = this.buf.indexOf('</sheetData>')
    const lr = this.buf.lastIndexOf('</row>')
    if (lr < 0 && end < 0) return
    const limit = end >= 0 ? end : lr + 6
    this.rowsIn(this.buf.slice(0, limit))
    if (end >= 0) { this.tail = this.buf.slice(end + 12); this.buf = ''; this.endData() } else this.buf = this.buf.slice(limit)
    if (this.lastRow >= this.firstRows) this.resolveReady()
    this.notify()
  }

  private endData() { this.afterData = true; this.resolveReady() }

  private parseHead(head: string, theme: string[]) {
    const d = /<dimension\b[^>]*\bref="([^"]+)"/.exec(head)?.[1]
    if (d) { try { const r = XLSX.utils.decode_range(d.includes(':') ? d : `${d}:${d}`); this.rows = Math.max(this.rows, r.e.r + 1); this.cols = Math.max(this.cols, r.e.c + 1) } catch { /* no dimension */ } }
    const cols = /<cols>([\s\S]*?)<\/cols>/.exec(head)
    if (cols) for (const m of cols[1]!.matchAll(/<col\b([^>]*?)\/?>/g)) {
      const mn = /\bmin="(\d+)"/.exec(m[1]!), mx = /\bmax="(\d+)"/.exec(m[1]!), w = /\bwidth="([\d.]+)"/.exec(m[1]!)
      const hid = /\bhidden="(1|true)"/.test(m[1]!)
      if (mn && mx && (w || hid)) for (let c = Number(mn[1]) - 1; c < Math.min(Number(mx[1]), Number(mn[1]) + 1000); c++) this.colInfo.set(c, hid ? 0 : Math.round(Number(w![1]) * 7))
    }
    this.facts = { ...parseSheetFacts(head + '</worksheet>', theme) }
  }

  private grow() {
    this.cap *= 2
    const g = <T extends Uint16Array | Uint8Array | Float64Array>(a: T): T => { const b = new (a.constructor as new (n: number) => T)(this.cap); b.set(a); return b }
    this.ccol = g(this.ccol); this.ckind = g(this.ckind); this.cnum = g(this.cnum); this.csty = g(this.csty)
  }

  private rowsIn(text: string) {
    for (const rm of text.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const ra = rm[1]!
      const rn = /\br="(\d+)"/.exec(ra)
      const r = rn ? Number(rn[1]) - 1 : this.lastRow + 1
      if (r > this.lastRow) {
        if (r + 2 > this.rowStart.length) { const b = new Uint32Array(Math.max(r + 2, this.rowStart.length * 2)); b.set(this.rowStart); this.rowStart = b }
        for (let i = this.lastRow + 1; i <= r; i++) this.rowStart[i] = this.n
        this.lastRow = r
      }
      if (r + 1 > this.rows) this.rows = r + 1
      const hid = /\bhidden="(1|true)"/.test(ra), ht = /\bht="([\d.]+)"/.exec(ra), custom = /\bcustomHeight="(1|true)"/.test(ra)
      if (hid) this.rowInfo.set(r, 0)
      else if (ht && custom) this.rowInfo.set(r, Math.round(Number(ht[1]) * 4 / 3))
      const body = rm[2]
      if (!body) continue
      let col = -1
      for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = cm[1]!
        const ref = /\br="([A-Z]+)\d+"/.exec(a)
        col = ref ? colNum(ref[1]!) : col + 1
        const sm = /\bs="(\d+)"/.exec(a), tm = /\bt="(\w+)"/.exec(a)
        const sty = sm ? Number(sm[1]) : 0
        const inner = cm[2]
        let kind = K_NUM, num = NaN
        if (inner) {
          const t = tm?.[1]
          if (t === 'inlineStr') {
            let s = ''
            for (const x of inner.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) s += x[1] ?? ''
            kind = K_STR; num = this.extra.push(decode(s)) - 1
          } else {
            const v = /<v>([^<]*)<\/v>/.exec(inner)?.[1]
            if (v === undefined) { if (!sty) continue; num = NaN } // styled and empty: keeps its look
            else if (t === 's') { kind = K_SST; num = Number(v) }
            else if (t === 'b') { kind = K_BOOL; num = v === '1' ? 1 : 0 }
            else if (t === 'e') { kind = K_ERR; num = this.extra.push(decode(v)) - 1 }
            else if (t === 'str' || t === 'd') { kind = K_STR; num = this.extra.push(decode(v)) - 1 }
            else num = Number(v)
          }
        } else if (!sty) continue
        if (this.n >= this.cap) this.grow()
        this.ccol[this.n] = col; this.ckind[this.n] = kind; this.cnum[this.n] = num; this.csty[this.n] = sty; this.n++
        if (col + 1 > this.cols) this.cols = col + 1
      }
    }
  }

  private async finishTail(zip: JSZip, part: string, theme: string[]) {
    const xml = this.tail
    for (const m of xml.matchAll(/<mergeCell\b[^>]*\bref="([^"]+)"/g)) { try { this.merges.push(XLSX.utils.decode_range(m[1]!)) } catch { /* skip */ } }
    const f = parseSheetFacts(xml, theme)
    if (this.facts) this.facts.cf = f.cf
    if (this.facts) this.facts.drawings = await drawingsOf(zip, part, xml).catch(() => undefined)
    // Rows with no cells at the end still count as rows to the end of the dimension; nothing to fill: lookups past lastRow are empty.
  }

  private find(r: number, c: number): number {
    if (r > this.lastRow || r < 0) return -1
    const lo0 = this.rowStart[r]!, hi = r < this.lastRow ? this.rowStart[r + 1]! : this.n
    let lo = lo0, h = hi
    while (lo < h) { const m = (lo + h) >> 1; if (this.ccol[m]! < c) lo = m + 1; else h = m }
    return lo < hi && this.ccol[lo] === c ? lo : -1
  }

  style(r: number, c: number): number { const i = this.find(r, c); return i < 0 ? 0 : this.csty[i]! }

  private cellAt(i: number): XLSX.CellObject | undefined {
    const k = this.ckind[i]!, v = this.cnum[i]!
    if (k === K_NUM) {
      if (Number.isNaN(v)) return undefined
      const nf = this.looks[this.csty[i]!]?.nf
      let w: string
      try { w = XLSX.SSF.format(nf ?? 'General', v) } catch { w = String(v) }
      return { t: 'n', v, w, ...(nf ? { z: nf } : {}) }
    }
    if (k === K_SST) { const s = this.sst[v] ?? ''; return { t: 's', v: s, w: s } }
    if (k === K_BOOL) return { t: 'b', v: v === 1, w: v === 1 ? 'TRUE' : 'FALSE' }
    if (k === K_ERR) return { t: 'e', v: 0, w: this.extra[v] ?? '#VALUE!' }
    const s = this.extra[v] ?? ''
    return { t: 's', v: s, w: s }
  }

  get(r: number, c: number): XLSX.CellObject | undefined { const i = this.find(r, c); return i < 0 ? undefined : this.cellAt(i) }

  /** The non-empty cells of a range, row by row. */
  each(r0: number, c0: number, r1: number, c1: number, cb: (r: number, c: number, cell: XLSX.CellObject) => void): void {
    for (let r = Math.max(0, r0); r <= Math.min(r1, this.lastRow); r++) {
      const lo = this.rowStart[r]!, hi = r < this.lastRow ? this.rowStart[r + 1]! : this.n
      for (let i = lo; i < hi; i++) {
        const c = this.ccol[i]!
        if (c < c0) continue
        if (c > c1) break
        const cell = this.cellAt(i)
        if (cell) cb(r, c, cell)
      }
    }
  }

  /** Numbers only, no cell objects built (statistics over millions of cells). */
  eachNumber(r0: number, c0: number, r1: number, c1: number, cb: (r: number, c: number, v: number) => void): void {
    for (let r = Math.max(0, r0); r <= Math.min(r1, this.lastRow); r++) {
      const lo = this.rowStart[r]!, hi = r < this.lastRow ? this.rowStart[r + 1]! : this.n
      for (let i = lo; i < hi; i++) {
        const c = this.ccol[i]!
        if (c < c0) continue
        if (c > c1) break
        if (this.ckind[i] === K_NUM && !Number.isNaN(this.cnum[i]!)) cb(r, c, this.cnum[i]!)
      }
    }
  }

  /** Count, numeric count, sum, min and max over a range straight from the arrays (select-all on millions of cells must stay instant). */
  stats(r0: number, c0: number, r1: number, c1: number): { count: number; numeric: number; sum: number; min: number; max: number } {
    let count = 0, numeric = 0, sum = 0, min = Infinity, max = -Infinity
    for (let r = Math.max(0, r0); r <= Math.min(r1, this.lastRow); r++) {
      const lo = this.rowStart[r]!, hi = r < this.lastRow ? this.rowStart[r + 1]! : this.n
      for (let i = lo; i < hi; i++) {
        const c = this.ccol[i]!
        if (c < c0) continue
        if (c > c1) break
        const k = this.ckind[i]!, v = this.cnum[i]!
        if (k === K_NUM) { if (Number.isNaN(v)) continue; count++; numeric++; sum += v; if (v < min) min = v; if (v > max) max = v } else count++
      }
    }
    return { count, numeric, sum, min, max }
  }

  get cellCount() { return this.n }
  get rowsRead() { return this.lastRow + 1 }
}
