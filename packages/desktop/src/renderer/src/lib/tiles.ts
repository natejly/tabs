/** Split-screen layout of bot chats: a binary tree whose leaves are bots. 'row' = side by side, 'col' = stacked. */
export type TileNode = { bot: string } | { dir: 'row' | 'col'; a: TileNode; b: TileNode; ratio: number }
export type Zone = 'left' | 'right' | 'top' | 'bottom'
export type Rect = { x: number; y: number; w: number; h: number }
export type Path = ('a' | 'b')[]

export const MIN_RATIO = 0.15
/** Preferred cell size. Below this the grid compacts, then scrolls once it hits the compact floor. */
export const MIN_W = 280
export const MIN_H = 200
export const COMPACT_W = 200
export const COMPACT_H = 140
export const TILE_GAP = 8
const KEY = 'tiles.layout'
const MIN_KEY = 'tiles.minimized'

const isLeaf = (n: TileNode): n is { bot: string } => 'bot' in n
export const leaves = (n: TileNode | null): string[] => (!n ? [] : isLeaf(n) ? [n.bot] : [...leaves(n.a), ...leaves(n.b)])
const clampRatio = (r: number) => Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, Number.isFinite(r) ? r : 0.5))

/** The edge nearest the point, by distance normalised to the rect's size. */
export function zoneAt(x: number, y: number, r: Rect): Zone {
  const fx = (x - r.x) / (r.w || 1), fy = (y - r.y) / (r.h || 1)
  const d: [Zone, number][] = [['left', fx], ['right', 1 - fx], ['top', fy], ['bottom', 1 - fy]]
  return d.reduce((m, c) => (c[1] < m[1] ? c : m))[0]
}

/** Drop-preview rect: the half of `r` the new tile would take. */
export function zoneRect(z: Zone, r: Rect): Rect {
  const w = r.w / 2, h = r.h / 2
  return z === 'left' ? { ...r, w } : z === 'right' ? { ...r, x: r.x + w, w } : z === 'top' ? { ...r, h } : { ...r, y: r.y + h, h }
}

const strip = (n: TileNode, bot: string): TileNode | null => {
  if (isLeaf(n)) return n.bot === bot ? null : n
  const a = strip(n.a, bot), b = strip(n.b, bot)
  return !a ? b : !b ? a : a === n.a && b === n.b ? n : { ...n, a, b }
}

/** Closes a tile: its sibling takes the parent's place; fewer than two tiles left ends tiling (null). */
export function remove(layout: TileNode, bot: string): TileNode | null {
  const n = strip(layout, bot)
  return n && !isLeaf(n) ? n : null
}

/** Splits `target`'s tile and puts `newBot` on the `zone` side. Returns the same layout (or null) when refused. */
export function insert(layout: TileNode | null, target: string, newBot: string, zone: Zone): TileNode | null {
  const base = layout ?? { bot: target }
  const tiled = leaves(base)
  if (newBot === target || !tiled.includes(target)) return layout
  const rest = strip(base, newBot) ?? { bot: target }
  const dir = zone === 'left' || zone === 'right' ? 'row' : 'col'
  const first = zone === 'left' || zone === 'top'
  const put = (n: TileNode): TileNode => isLeaf(n)
    ? (n.bot === target ? { dir, ratio: 0.5, a: first ? { bot: newBot } : n, b: first ? n : { bot: newBot } } : n)
    : { ...n, a: put(n.a), b: put(n.b) }
  return put(rest)
}

export function setRatio(n: TileNode, path: Path, ratio: number): TileNode {
  if (isLeaf(n)) return n
  if (!path.length) return { ...n, ratio: clampRatio(ratio) }
  return path[0] === 'a' ? { ...n, a: setRatio(n.a, path.slice(1), ratio) } : { ...n, b: setRatio(n.b, path.slice(1), ratio) }
}

/** Pixel rect of every tile in a w x h container. */
export function leafRects(n: TileNode, w: number, h: number, x = 0, y = 0): Record<string, Rect> {
  if (isLeaf(n)) return { [n.bot]: { x, y, w, h } }
  const row = n.dir === 'row'
  const aw = row ? w * n.ratio : w, ah = row ? h : h * n.ratio
  return { ...leafRects(n.a, aw, ah, x, y), ...leafRects(n.b, row ? w - aw : w, row ? h : h - ah, row ? x + aw : x, row ? y : y + ah) }
}

/** Too cramped for side-by-side: any tile under MIN_W x MIN_H. */
export const stacked = (n: TileNode, w: number, h: number): boolean => Object.values(leafRects(n, w, h)).some((r) => r.w < MIN_W || r.h < MIN_H)

/** The tile nearest `from` in direction `dir`, or null. */
export function neighbor(rects: Record<string, Rect>, from: string, dir: Zone): string | null {
  const f = rects[from]
  if (!f) return null
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2
  let best: string | null = null, bestScore = Infinity
  for (const [id, r] of Object.entries(rects)) {
    if (id === from) continue
    const dx = r.x + r.w / 2 - cx, dy = r.y + r.h / 2 - cy
    const [main, cross] = dir === 'left' || dir === 'right' ? [dx * (dir === 'left' ? -1 : 1), Math.abs(dy)] : [dy * (dir === 'top' ? -1 : 1), Math.abs(dx)]
    if (main <= 0) continue
    const score = main + cross * 2
    if (score < bestScore) { bestScore = score; best = id }
  }
  return best
}

/** Validates persisted JSON: unknown bots and bad shapes are dropped; fewer than two tiles means no layout. */
export function sanitize(raw: unknown, known: Iterable<string>): TileNode | null {
  const ok = new Set(known), seen = new Set<string>()
  const walk = (v: unknown): TileNode | null => {
    if (!v || typeof v !== 'object') return null
    const o = v as Record<string, unknown>
    if (typeof o.bot === 'string') {
      if (!ok.has(o.bot) || seen.has(o.bot)) return null
      seen.add(o.bot); return { bot: o.bot }
    }
    if (o.dir !== 'row' && o.dir !== 'col') return null
    const a = walk(o.a), b = walk(o.b)
    return !a ? b : !b ? a : { dir: o.dir, a, b, ratio: clampRatio(Number(o.ratio)) }
  }
  const n = walk(raw)
  return n && !isLeaf(n) ? n : null
}

/**
 * Columns and rows for `n` tiles on a w×h stage.
 * Prefers chat-shaped cells (a bit taller than wide), then fewer empty cells.
 * A cell under MIN is a penalty; under the compact floor is refused unless nothing else fits.
 * ponytail: O(n) search. Fine for a handful of bots; a closed form if this ever tiles dozens.
 */
export function gridShape(n: number, w: number, h: number): { cols: number; rows: number } {
  if (n <= 1) return { cols: 1, rows: 1 }
  let best = { cols: 1, rows: n, score: Infinity }
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols)
    const cw = w / cols, ch = h / rows
    const cramped = cw < COMPACT_W || ch < COMPACT_H
    const tight = cw < MIN_W || ch < MIN_H
    const aspect = cw / Math.max(ch, 1)
    const empty = cols * rows - n
    const score = (cramped ? 1000 : 0) + (tight ? 20 : 0) + empty * 2 + Math.abs(Math.log(aspect / 0.9)) * 12
    if (score < best.score) best = { cols, rows, score }
  }
  return { cols: best.cols, rows: best.rows }
}

export interface Grid { cols: number; rows: number; rects: Record<string, Rect>; contentW: number; contentH: number; scroll: boolean }

/** Equal cells in reading order. Compacts between the compact floor and MIN; scrolls once a cell would be smaller than the floor. */
export function gridOf(ids: string[], w: number, h: number): Grid {
  if (!ids.length || w <= 0 || h <= 0) return { cols: 1, rows: 1, rects: {}, contentW: Math.max(0, w), contentH: Math.max(0, h), scroll: false }
  const { cols, rows } = gridShape(ids.length, w, h)
  const natW = w / cols, natH = h / rows
  const cellW = natW < COMPACT_W ? COMPACT_W : natW
  const cellH = natH < COMPACT_H ? COMPACT_H : natH
  const contentW = Math.max(w, cellW * cols)
  const contentH = Math.max(h, cellH * rows)
  const rects: Record<string, Rect> = {}
  ids.forEach((id, i) => {
    const c = i % cols, r = Math.floor(i / cols)
    rects[id] = { x: c * cellW + TILE_GAP / 2, y: r * cellH + TILE_GAP / 2, w: Math.max(0, cellW - TILE_GAP), h: Math.max(0, cellH - TILE_GAP) }
  })
  return { cols, rows, rects, contentW, contentH, scroll: contentW > w + 0.5 || contentH > h + 0.5 }
}

/** Bots still drawn as tiles. Ids in `minimized` that are not tiled are ignored. */
export function openIds(ids: readonly string[], minimized: Iterable<string>): string[] {
  const hide = new Set(minimized)
  return ids.filter((id) => !hide.has(id))
}

export function loadLayout(known: Iterable<string>): TileNode | null {
  try { return sanitize(JSON.parse(localStorage.getItem(KEY) ?? 'null'), known) } catch { return null }
}
export function saveLayout(n: TileNode | null): void {
  try { n ? localStorage.setItem(KEY, JSON.stringify(n)) : localStorage.removeItem(KEY) } catch { /* private mode etc. */ }
}

export function loadMinimized(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(MIN_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}
export function saveMinimized(ids: readonly string[]): void {
  try { ids.length ? localStorage.setItem(MIN_KEY, JSON.stringify([...ids])) : localStorage.removeItem(MIN_KEY) } catch { /* private mode etc. */ }
}

const FOCUS = 'tiles.focus'
export const loadFocus = (): string | null => { try { return localStorage.getItem(FOCUS) } catch { return null } }
export const saveFocus = (id: string): void => { try { localStorage.setItem(FOCUS, id) } catch { /* private mode etc. */ } }
