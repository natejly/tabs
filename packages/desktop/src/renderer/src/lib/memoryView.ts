import type { MemoryLine } from '@boathouse/protocol'

/** Line plus the supersede fields, when that run has published them. */
export type MemoryViewLine = MemoryLine & {
  supersededBy?: string
  contradicts?: string
}

/** Local calendar day (YYYY-MM-DD): a note written at 8 PM must not show tomorrow's date. */
export function memoryDay(ms: number): string {
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function memoryMeta(row: MemoryViewLine): string {
  return [memoryDay(row.createdAt), row.source].filter(Boolean).join(' · ')
}

export function lineMatches(row: MemoryViewLine, q: string): boolean {
  const s = q.trim().toLowerCase()
  if (!s) return true
  return [row.text, row.source ?? '', memoryDay(row.createdAt), row.by ?? ''].join('\n').toLowerCase().includes(s)
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** Keep unknown JSON fields the current MemoryLine type does not declare yet. */
export function asViewLine(row: MemoryLine): MemoryViewLine {
  const r = row as MemoryLine & { supersededBy?: unknown; contradicts?: unknown; contradiction?: unknown }
  const supersededBy = str(r.supersededBy)
  const contradicts = str(r.contradicts) ?? str(r.contradiction)
  return { ...row, ...(supersededBy ? { supersededBy } : {}), ...(contradicts ? { contradicts } : {}) }
}

export interface Conflict {
  kind: 'superseded' | 'contradiction'
  line: MemoryViewLine
  other?: MemoryViewLine
  otherId: string
}

export function conflicts(rows: MemoryViewLine[]): Conflict[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const out: Conflict[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.supersededBy) {
      const key = `s:${row.id}:${row.supersededBy}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push({ kind: 'superseded', line: row, other: byId.get(row.supersededBy), otherId: row.supersededBy })
      }
    }
    if (row.contradicts && row.contradicts !== row.id) {
      const key = `c:${[row.id, row.contradicts].sort().join(':')}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push({ kind: 'contradiction', line: row, other: byId.get(row.contradicts), otherId: row.contradicts })
      }
    }
  }
  return out
}

export function visibleConflicts(rows: MemoryViewLine[], q: string): Conflict[] {
  const all = conflicts(rows)
  const s = q.trim().toLowerCase()
  if (!s) return all
  return all.filter((c) => lineMatches(c.line, q) || (c.other ? lineMatches(c.other, q) : c.otherId.toLowerCase().includes(s)))
}

/** OptMem block id. `hi` is exclusive, matching mem_tree. */
export function rangeLabel(lo: number, hi: number): string {
  return hi - lo === 1 ? `#${lo}` : `#${lo}-${hi - 1}`
}

export interface SummaryNode { lo: number; hi: number; text: string }
export interface SummaryBranch extends SummaryNode { children: SummaryBranch[] }

/** Flat or nested nodes into a containment tree. A node hangs off the smallest node that contains it. */
export function summaryTree(nodes: SummaryNode[]): SummaryBranch[] {
  const branches: SummaryBranch[] = nodes
    .filter((n) => Number.isInteger(n.lo) && Number.isInteger(n.hi) && n.hi > n.lo && typeof n.text === 'string')
    .map((n) => ({ lo: n.lo, hi: n.hi, text: n.text, children: [] }))
  const roots: SummaryBranch[] = []
  for (const b of branches) {
    let parent: SummaryBranch | undefined
    for (const p of branches) {
      if (p === b || p.hi - p.lo <= b.hi - b.lo) continue
      if (p.lo <= b.lo && p.hi >= b.hi && (!parent || p.hi - p.lo < parent.hi - parent.lo)) parent = p
    }
    ;(parent ? parent.children : roots).push(b)
  }
  const sort = (list: SummaryBranch[]) => { list.sort((a, b) => a.lo - b.lo || a.hi - b.hi); for (const n of list) sort(n.children) }
  sort(roots)
  return roots
}

export function filterSummary(nodes: SummaryBranch[], q: string): SummaryBranch[] {
  const s = q.trim().toLowerCase()
  if (!s) return nodes
  const walk = (n: SummaryBranch): SummaryBranch | null => {
    if (`${n.text}\n${rangeLabel(n.lo, n.hi)}`.toLowerCase().includes(s)) return n
    const children = n.children.map(walk).filter((c): c is SummaryBranch => c !== null)
    return children.length === 0 ? null : { ...n, children }
  }
  return nodes.map(walk).filter((n): n is SummaryBranch => n !== null)
}

/** Lines from a bare array or `{ memories }`. */
export function memoriesFromBody(body: unknown): MemoryLine[] {
  if (Array.isArray(body)) return body as MemoryLine[]
  if (body && typeof body === 'object' && Array.isArray((body as { memories?: unknown }).memories)) return (body as { memories: MemoryLine[] }).memories
  return []
}

/** null when this response has no tree (today's bare list). `[]` when the tree key is present and empty. */
export function treeFromBody(body: unknown): SummaryNode[] | null {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return null
  if (!('tree' in body) && !('nodes' in body)) return null
  return parseSummaryNodes(body) ?? []
}

/** null = the body is not a tree. An empty array is a tree with no nodes. */
export function parseSummaryNodes(body: unknown): SummaryNode[] | null {
  if (body == null || typeof body !== 'object') return null
  const raw = Array.isArray(body) ? body : ((body as { nodes?: unknown }).nodes ?? (body as { tree?: unknown }).tree)
  if (!Array.isArray(raw)) return null
  const byKey = new Map<string, SummaryNode>()
  const walk = (list: unknown[]) => {
    for (const n of list) {
      const node = oneNode(n)
      if (node) byKey.set(`${node.lo}-${node.hi}`, node)
      const kids = n && typeof n === 'object' ? (n as { children?: unknown }).children : undefined
      if (Array.isArray(kids)) walk(kids)
    }
  }
  walk(raw)
  return [...byKey.values()]
}

function oneNode(n: unknown): SummaryNode | null {
  if (!n || typeof n !== 'object') return null
  const o = n as { lo?: unknown; hi?: unknown; text?: unknown; summary?: unknown; range?: unknown }
  let lo = typeof o.lo === 'number' ? o.lo : undefined
  let hi = typeof o.hi === 'number' ? o.hi : undefined
  if ((lo === undefined || hi === undefined) && typeof o.range === 'string') {
    const m = /^(\d+)-(\d+)$/.exec(o.range.trim())
    if (m) { lo = Number(m[1]); hi = Number(m[2]) + 1 }
  }
  const text = typeof o.text === 'string' ? o.text : typeof o.summary === 'string' ? o.summary : undefined
  if (lo === undefined || hi === undefined || text === undefined || !Number.isInteger(lo) || !Number.isInteger(hi) || hi <= lo) return null
  return { lo, hi, text }
}

/** The most one memory holds: the server counts bytes, so a long accented or emoji note can hit it before 280 characters. */
export const MEMORY_MAX = 280
export const memoryBytes = (s: string): number => new TextEncoder().encode(s).length
/** Bytes over the limit (0 when it fits). */
export const memoryOver = (s: string): number => Math.max(0, memoryBytes(s.trim()) - MEMORY_MAX)
/** The Add form after a note went in: empty, and "Share with every Bot" unticked, so the next note is never shared by accident. */
export const afterMemoryAdd = (): { text: string; shared: boolean } => ({ text: '', shared: false })
