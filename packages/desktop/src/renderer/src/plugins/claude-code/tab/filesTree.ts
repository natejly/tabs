import type { IconName } from '../../../components/icons'
import type { FileEntry, Listing } from './viewApi'

const CODE = /\.(tsx?|jsx?|mjs|cjs|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|sh|zsh|css|scss|json|ya?ml|toml|sql|lua)$/i
const IMG = /\.(png|jpe?g|gif|webp|svg|ico|avif|bmp)$/i
const SHEET = /\.(csv|tsv|xlsx?)$/i

/** The icon of a tree row, by kind and file extension (the shared set has no per-language glyphs). */
export function fileIcon(e: Pick<FileEntry, 'name' | 'kind'>): IconName {
  if (e.kind === 'dir') return 'folder'
  if (IMG.test(e.name)) return 'image'
  if (SHEET.test(e.name)) return 'sheet'
  if (/\.html?$/i.test(e.name)) return 'globe'
  return CODE.test(e.name) ? 'code' : 'file'
}

/** Single-child folders show as one row, `a/b/c`. Follows an open folder whose listing is exactly one folder; returns the last folder of the run and the names joined. */
export function flattenChain(e: FileEntry, nodes: Record<string, unknown>, open: ReadonlySet<string>): { tail: string; label: string } {
  let tail = e.path; let label = e.name
  for (let i = 0; i < 64 && open.has(tail); i++) {
    const n = nodes[tail] as Listing | undefined
    const only = n && typeof n === 'object' && 'entries' in n && n.entries.length === 1 && !n.truncated ? n.entries[0]! : null
    if (!only || only.kind !== 'dir' || only.blocked) break
    tail = only.path; label += `/${only.name}`
  }
  return { tail, label }
}

export const clampTreeW = (n: number): number => Math.min(560, Math.max(160, Math.round(n)))

/** Rows between `a` and `b` (both included) in the visible order; just `b` when `a` is not shown. */
export function rangeBetween(order: readonly string[], a: string | null, b: string): string[] {
  const i = a === null ? -1 : order.indexOf(a), j = order.indexOf(b)
  if (j < 0) return []
  if (i < 0) return [b]
  return order.slice(Math.min(i, j), Math.max(i, j) + 1)
}

/**
 * A click on a row with a modifier: Cmd/Ctrl toggles it, Shift selects from the anchor to it (Cmd+Shift adds that range to what is selected). Returns the new selection and anchor.
 * Shift keeps the anchor, so the range can be moved; Cmd moves it to the clicked row.
 */
export function selectRow(order: readonly string[], sel: ReadonlySet<string>, anchor: string | null, path: string, mod: { shift: boolean; toggle: boolean }): { sel: Set<string>; anchor: string } {
  if (mod.shift) { const next = mod.toggle ? new Set(sel) : new Set<string>(); for (const p of rangeBetween(order, anchor, path)) next.add(p); return { sel: next, anchor: anchor ?? path } }
  const next = new Set(sel)
  if (next.has(path)) next.delete(path); else next.add(path)
  return { sel: next, anchor: path }
}

/** The row `delta` steps from `from` in the visible order, clamped to the ends; the first row when `from` is not shown. */
export const stepRow = (order: readonly string[], from: string | null, delta: number): string | undefined => {
  if (!order.length) return undefined
  const i = from === null ? -1 : order.indexOf(from)
  return order[i < 0 ? 0 : Math.max(0, Math.min(order.length - 1, i + delta))]
}

/** What a drag of `path` carries: the whole selection when the row is part of a selection of several, else the row alone. Folders are never dragged. */
export const dragSet = (sel: ReadonlySet<string>, path: string, isFile: (p: string) => boolean): string[] =>
  (sel.size > 1 && sel.has(path) ? [...sel] : [path]).filter(isFile)

/** The composer's text for dropped tree rows: `@a @b `. */
export const mentionText = (paths: readonly string[]): string => paths.map((p) => `@${p}`).join(' ')

/** What a drop on the composer inserts: every row of a multi-row drag (`many`, a JSON array of paths) or the single row (`one`). Empty when the drop carries neither. */
export function treeMentions(many: string, one: string): string {
  if (many) { try { const v = JSON.parse(many) as unknown; if (Array.isArray(v)) { const ps = v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 50); if (ps.length) return mentionText(ps) } } catch { /* fall back to the single row */ } }
  return one ? `@${one}` : ''
}
