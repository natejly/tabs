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
