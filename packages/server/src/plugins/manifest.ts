import type { ManifestItem } from '@boathouse/protocol'

/** Turn-manifest item helpers. A manifest holds ids and short labels, never content. */
export const MANIFEST_MAX = 60
const short = (s: string, n = 80): string => s.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, n) // labels may come from untrusted data: one line, no control characters, capped
export const injected = (plugin: string, kind: string, id: string, label: string): ManifestItem => ({ kind: short(kind, 24), id: short(id, 200), label: short(label), how: 'injected', plugin })
export const opened = (plugin: string, kind: string, id: string, label: string): ManifestItem => ({ kind: short(kind, 24), id: short(id, 200), label: short(label), how: 'opened', plugin })

/** Add items to a manifest without duplicates (same how+kind+id) or growth past MANIFEST_MAX. */
export function addItems(into: ManifestItem[], items: ManifestItem[]): void {
  for (const it of items) {
    if (into.length >= MANIFEST_MAX) return
    if (!into.some((x) => x.how === it.how && x.kind === it.kind && x.id === it.id)) into.push(it)
  }
}
