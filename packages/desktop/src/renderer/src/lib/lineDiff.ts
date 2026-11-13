// Line diff (Myers, O(ND)) for the file review view. Pure and unit-tested; the server's own `diffHunks` serves chat cards and stays as is.

export type DiffOp = { t: ' ' | '+' | '-'; text: string; /** 1-based line in the old text (absent for '+'). */ a?: number; /** 1-based line in the new text (absent for '-'). */ b?: number }
export type Row = DiffOp | { t: 'skip'; n: number }
export interface Pair { l?: DiffOp; r?: DiffOp }

/** Past this many edits Myers' trace gets heavy; the changed middle is shown as removed then added. */
const MAX_D = 1500

export const toLines = (s: string): string[] => (s === '' ? [] : s.replace(/\n$/, '').split('\n'))

/** Edit script between two line arrays: '=' pairs and the '-'/'+' lines, in order. */
function myers(a: string[], b: string[]): ['=' | '-' | '+', number, number][] {
  const n = a.length, m = b.length, max = Math.min(n + m, MAX_D), off = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  let hit = false
  for (let d = 0; d <= max && !hit; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2)) // v as it was after d-1, for k in [-d-1, d+1]
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) { x++; y++ }
      v[off + k] = x
      if (x >= n && y >= m) { hit = true; break }
    }
  }
  if (!hit) return [...a.map((_, i): ['-', number, number] => ['-', i, 0]), ...b.map((_, i): ['+', number, number] => ['+', 0, i])]
  const out: ['=' | '-' | '+', number, number][] = []
  let x = n, y = m
  for (let d = trace.length - 1; d >= 0; d--) {
    const w = trace[d]!, at = (k: number) => w[k + d + 1]!
    const k = x - y
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
    const px = at(prevK), py = px - prevK
    while (x > px && y > py) { x--; y--; out.push(['=', x, y]) }
    if (d > 0) out.push(x === px ? ['+', 0, py] : ['-', px, 0])
    x = px; y = py
  }
  return out.reverse()
}

/** The line diff of two texts, every line once, numbered on both sides. A final newline is not a line of its own. */
export function diffLines(oldText: string, newText: string): DiffOp[] {
  const a = toLines(oldText), b = toLines(newText)
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  let ea = a.length, eb = b.length
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb-- }
  const ops: DiffOp[] = []
  for (let i = 0; i < s; i++) ops.push({ t: ' ', text: a[i]!, a: i + 1, b: i + 1 })
  for (const [t, i, j] of myers(a.slice(s, ea), b.slice(s, eb))) {
    if (t === '=') ops.push({ t: ' ', text: a[s + i]!, a: s + i + 1, b: s + j + 1 })
    else if (t === '-') ops.push({ t: '-', text: a[s + i]!, a: s + i + 1 })
    else ops.push({ t: '+', text: b[s + j]!, b: s + j + 1 })
  }
  for (let i = ea; i < a.length; i++) ops.push({ t: ' ', text: a[i]!, a: i + 1, b: eb + (i - ea) + 1 })
  return ops
}

export const diffStats = (ops: DiffOp[]): { added: number; removed: number } => ({ added: ops.filter((o) => o.t === '+').length, removed: ops.filter((o) => o.t === '-').length })

/** Changed lines with `context` unchanged lines around them; the rest collapse to one `skip` row. */
export function withContext(ops: DiffOp[], context = 3): Row[] {
  const keep = new Array<boolean>(ops.length).fill(false)
  ops.forEach((o, i) => { if (o.t !== ' ') for (let j = Math.max(0, i - context); j <= Math.min(ops.length - 1, i + context); j++) keep[j] = true })
  const rows: Row[] = []
  let gap = 0
  ops.forEach((o, i) => {
    if (keep[i]) { if (gap) rows.push({ t: 'skip', n: gap }); gap = 0; rows.push(o) } else gap++
  })
  if (gap) rows.push({ t: 'skip', n: gap })
  return rows
}

/** Side-by-side rows: a run of removals sits next to the run of additions that follows it, line for line. */
export function pairUp(rows: Row[]): (Pair | { skip: number })[] {
  const out: (Pair | { skip: number })[] = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!
    if (r.t === 'skip') { out.push({ skip: r.n }); continue }
    if (r.t === ' ') { out.push({ l: r, r }); continue }
    const dels: DiffOp[] = [], adds: DiffOp[] = []
    for (; i < rows.length; i++) {
      const x = rows[i]!
      if (x.t === '-') dels.push(x); else if (x.t === '+') adds.push(x); else break
    }
    i--
    for (let j = 0; j < Math.max(dels.length, adds.length); j++) out.push({ l: dels[j], r: adds[j] })
  }
  return out
}

/** The old text rebuilt from a diff (a self-check for tests and callers that must be sure nothing was lost). */
export const applyOps = (ops: DiffOp[], side: 'old' | 'new'): string => ops.filter((o) => o.t === ' ' || o.t === (side === 'old' ? '-' : '+')).map((o) => o.text).join('\n')
