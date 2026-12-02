/**
 * The Stage's split as a grid of up to 4 panes: columns of rows. Pure (no React, no storage): stage.ts holds it in state, the UI draws `rects`.
 *
 * `cols` is the pane count per column, left to right. Panes are listed in reading order: the left column top to bottom, then the right one.
 * Shapes: [1,1] side by side, [2] stacked, [1,2] one left and two stacked right, [2,1] the mirror, [2,2] a 2x2. One pane is no split (a null group).
 * A pane with a null id is EMPTY: it awaits a pick. At most one is empty at a time.
 */
export type Cols = number[]
export type Edge = 'left' | 'right' | 'top' | 'bottom'
export type Dir = 'left' | 'right' | 'up' | 'down'
export const MAX_PANES = 4
export interface SplitGroup { ids: (string | null)[]; cols: Cols }
/** `x`: the left column's share of the width (two columns). `y[c]`: the top pane's share of column c's height (when column c has two panes). */
export interface GridSizes { x: number; y: [number, number] }
export interface PaneRect { left: number; top: number; width: number; height: number }

export const HALF_MIN = 0.2
export const HALF_MAX = 0.8
export const clampHalf = (h: number): number => Math.min(HALF_MAX, Math.max(HALF_MIN, h))

const SHAPES = new Set(['1,1', '2', '1,2', '2,1', '2,2'])
export const isShape = (cols: unknown): cols is Cols => Array.isArray(cols) && cols.every((n) => Number.isInteger(n)) && SHAPES.has(cols.join(','))
const sum = (c: Cols): number => c.reduce((a, b) => a + b, 0)
/** [column, row] of pane `i`. */
function at(cols: Cols, i: number): [number, number] {
  let k = i
  for (let c = 0; c < cols.length; c++) { if (k < cols[c]!) return [c, k]; k -= cols[c]! }
  return [-1, -1]
}
/** Index of the pane at [column, row]. */
const indexOf = (cols: Cols, c: number, r: number): number => cols.slice(0, c).reduce((a, b) => a + b, 0) + r

export const paneCount = (g: SplitGroup | null): number => (g ? g.ids.length : 1)
export const canSplit = (g: SplitGroup | null): boolean => paneCount(g) < MAX_PANES
/** Index of the empty pane, or -1. */
export const emptyIndex = (g: SplitGroup | null): number => (g ? g.ids.indexOf(null) : -1)

/**
 * Add a pane beside the pane holding `anchorId` (null group: `anchorId` is the lone pane). `newId` null adds an EMPTY pane (none if one exists already).
 * Which edges work, and what they mean (a third column does not exist, so left/right never add one to a two-column layout):
 * - one pane: left/right -> [1,1] (new on that side); top/bottom -> [2].
 * - [2] (stacked): left/right -> the new pane is a full-height column on that side, the two old panes stack in the other ([1,2] / [2,1]); top/bottom: invalid (a column holds 2).
 * - [1,1], [1,2], [2,1]: top/bottom of a pane whose column has ONE pane stacks the new pane into that column (above or below it); left/right: invalid.
 * - [2,2], or any edge that is invalid: null. Also null when `newId` is already in the group (use swapPanes) or the anchor is not in it.
 */
export function addPane(g: SplitGroup | null, anchorId: string, newId: string | null, edge: Edge): SplitGroup | null {
  const ids = g ? g.ids : [anchorId]
  const cols = g ? g.cols : [1]
  const k = ids.indexOf(anchorId)
  if (k < 0 || ids.length >= MAX_PANES) return null
  if (newId === null ? ids.includes(null) : ids.includes(newId)) return null
  const horiz = edge === 'left' || edge === 'right'
  const before = edge === 'left' || edge === 'top'
  const put = (at: number): (string | null)[] => [...ids.slice(0, at), newId, ...ids.slice(at)]
  if (ids.length === 1) return horiz ? { ids: before ? [newId, anchorId] : [anchorId, newId], cols: [1, 1] } : { ids: before ? [newId, anchorId] : [anchorId, newId], cols: [2] }
  if (cols.length === 1) { // [2]
    if (!horiz) return null
    return before ? { ids: [newId, ...ids], cols: [1, 2] } : { ids: [...ids, newId], cols: [2, 1] }
  }
  if (horiz) return null
  const [c] = at(cols, k)
  if (cols[c] !== 1) return null
  return { ids: put(before ? k : k + 1), cols: cols.map((n, i) => (i === c ? 2 : n)) }
}

/** Edges where a drop on pane `index` would work (so the UI shows only valid zones). `g` null: the lone pane. */
export function dropEdges(g: SplitGroup | null, index = 0): Edge[] {
  const anchor = g ? g.ids[index] : 'a'
  if (anchor === undefined || anchor === null) return []
  const probe = g ?? null
  return (['left', 'right', 'top', 'bottom'] as const).filter((e) => addPane(probe, anchor, '\0new', e) !== null)
}

/** Remove pane `index`; the layout collapses (an emptied column goes, a stacked pair leaves one). Null when one pane or fewer would remain: the caller shows the survivor alone. */
export function removePane(g: SplitGroup, index: number): SplitGroup | null {
  if (index < 0 || index >= g.ids.length || g.ids.length <= 2) return null
  const [c] = at(g.cols, index)
  const cols = g.cols.map((n, i) => (i === c ? n - 1 : n)).filter((n) => n > 0)
  return { ids: g.ids.filter((_, i) => i !== index), cols }
}

/** Put `id` in pane `index`. If `id` is in another pane the two swap (the vacated pane gets what `index` held, so moving a tab into the empty pane leaves its old pane empty). */
export function fillPane(g: SplitGroup, index: number, id: string | null): SplitGroup {
  if (index < 0 || index >= g.ids.length) return g
  const ids = [...g.ids], from = id === null ? -1 : ids.indexOf(id)
  if (from === index) return g
  if (from >= 0) ids[from] = ids[index]!
  ids[index] = id
  return { ids, cols: g.cols }
}
export function swapPanes(g: SplitGroup, i: number, j: number): SplitGroup {
  if (i === j || i < 0 || j < 0 || i >= g.ids.length || j >= g.ids.length) return g
  const ids = [...g.ids]; [ids[i], ids[j]] = [ids[j]!, ids[i]!]
  return { ids, cols: g.cols }
}

export const DEFAULT_SIZES: GridSizes = { x: 0.5, y: [0.5, 0.5] }
/** Every pane's box as fractions 0..1 of the body, in pane order. Shares are clamped to HALF_MIN..HALF_MAX. */
export function rects(g: SplitGroup, sizes: GridSizes = DEFAULT_SIZES): PaneRect[] {
  const x = g.cols.length === 2 ? clampHalf(sizes.x) : 1
  const out: PaneRect[] = []
  g.cols.forEach((n, c) => {
    const left = c === 0 ? 0 : x, width = g.cols.length === 1 ? 1 : c === 0 ? x : 1 - x
    if (n === 1) out.push({ left, top: 0, width, height: 1 })
    else { const y = clampHalf(sizes.y[c] ?? 0.5); out.push({ left, top: 0, width, height: y }, { left, top: y, width, height: 1 - y }) }
  })
  return out
}
/**
 * StageState keeps two numbers, `half` and `rows`, so saved states from the two-item split still work: `half` is the left column's share (x) of a two-column shape and,
 * for the single-column [2], the top pane's share (y[0]); `rows` is y for the two-column shapes.
 */
export function gridSizes(g: SplitGroup, half: number, rows: readonly [number, number]): GridSizes {
  return g.cols.length === 1 ? { x: 0.5, y: [half, rows[1]] } : { x: half, y: [rows[0], rows[1]] }
}

/** The pane one step `dir` from `index`, or null. Sideways keeps the row (a lone pane spans both rows: it goes to the neighbour column's top pane, and a stacked pane's row clamps to the target's). */
export function neighbour(g: SplitGroup, index: number, dir: Dir): number | null {
  const [c, r] = at(g.cols, index)
  if (c < 0) return null
  if (dir === 'up' || dir === 'down') { const to = r + (dir === 'up' ? -1 : 1); return to < 0 || to >= g.cols[c]! ? null : indexOf(g.cols, c, to) }
  const tc = c + (dir === 'left' ? -1 : 1)
  if (tc < 0 || tc >= g.cols.length) return null
  return indexOf(g.cols, tc, Math.min(r, g.cols[tc]! - 1))
}

/**
 * A persisted group as a SplitGroup, or null: the shape must be one of the five, ids unique strings or null (at most one null, at least one id).
 * `validIds` (null: not checked) drops panes whose item is gone, collapsing the layout. A bare array is the old two-item split ([left, right]).
 */
export function sanitizeGroup(raw: unknown, validIds: ReadonlySet<string> | null): SplitGroup | null {
  const o = (raw && typeof raw === 'object' ? raw : null) as Record<string, unknown> | null
  if (!o) return null
  const rawIds = Array.isArray(o) ? o : o.ids, cols = Array.isArray(o) ? [1, 1] : o.cols
  if (!Array.isArray(rawIds) || !isShape(cols) || rawIds.length !== sum(cols)) return null
  if (!rawIds.every((x) => x === null || (typeof x === 'string' && x.length > 0))) return null
  const seen = rawIds.filter((x): x is string => x !== null)
  if (new Set(seen).size !== seen.length || seen.length === 0 || rawIds.length - seen.length > 1) return null
  let g: SplitGroup | null = { ids: [...rawIds], cols: [...cols] }
  if (validIds) {
    for (const id of seen) {
      if (validIds.has(id) || !g) continue
      const i = g.ids.indexOf(id)
      g = i < 0 ? g : removePane(g, i)
    }
  }
  return g && g.ids.some((x) => x !== null) ? g : null
}

/** A divider's share `h` kept to 20-80% and never leaving a pane under `minPx` of the `totalPx` it divides (the clamp wins when two minimums cannot both hold). */
export function paneShare(h: number, totalPx: number, minPx: number): number {
  const min = minPx / Math.max(1, totalPx)
  return Math.min(1 - min, Math.max(min, clampHalf(h)))
}

/** A narrow body cannot hold three or four panes in a grid: they stack as equal rows, in pane order (no dividers). */
export const stackedRects = (n: number): PaneRect[] => Array.from({ length: n }, (_, i) => ({ left: 0, top: i / n, width: 1, height: 1 / n }))

/**
 * Which panes may hold a live event stream. Every stream counts against Chromium's 6 connections per origin and the window already holds about 2
 * (the global stream and the open chat), so at most `max` panes stream: the focused one first, then the rest in reading order. The others reopen from their cursor when they get a slot.
 */
export function streamPanes(ids: readonly string[], focused: string | null, max = 2): Set<string> {
  const order = focused && ids.includes(focused) ? [focused, ...ids.filter((x) => x !== focused)] : [...ids]
  return new Set(order.slice(0, max))
}

/**
 * What dropping tab `dragId` on edge `edge` of the pane holding `anchorId` does: the new group, and where the new pane sits at default shares (the region the UI highlights).
 * Dropped on its own pane the tab adds an EMPTY pane (the picker); a tab already in the grid moves (it leaves its pane first, so a full grid can still take a move). Null: that edge is not valid.
 */
export function planDrop(g: SplitGroup | null, anchorId: string, dragId: string | null, edge: Edge): { group: SplitGroup; region: PaneRect; index: number } | null {
  const own = dragId === anchorId
  const base = !own && g && dragId && g.ids.includes(dragId) ? removePane(g, g.ids.indexOf(dragId)) : g
  const nid = own ? null : (dragId ?? '\0new')
  const next = addPane(base, anchorId, nid, edge)
  const index = next ? next.ids.indexOf(nid) : -1
  return next && index >= 0 ? { group: next, region: rects(next)[index]!, index } : null
}
export const dropEdgesFor = (g: SplitGroup | null, anchorId: string, dragId: string | null): Edge[] => (['left', 'right', 'top', 'bottom'] as const).filter((e) => planDrop(g, anchorId, dragId, e) !== null)

/**
 * The edge a "split right" / "split below" (the chords and the tab menu) uses at the pane holding `anchorId`. There are at most two columns, so on a two-column grid "right" cannot add one:
 * it falls back to stacking under the pane (and "below" falls back to a column beside a stacked pair). Null when the pane takes no split (four panes, or its column is full and so are the columns).
 */
export function splitEdgeFor(g: SplitGroup | null, anchorId: string, want: 'right' | 'bottom'): Edge | null {
  const order: Edge[] = want === 'right' ? ['right', 'bottom'] : ['bottom', 'right']
  return order.find((e) => addPane(g, anchorId, null, e) !== null) ?? null
}
