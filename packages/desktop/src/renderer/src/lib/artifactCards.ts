import type { Entry } from '@boathouse/protocol'
import type { ReactNode } from 'react'

type ArtifactBody = Extract<Entry['body'], { kind: 'artifact' }>
const art = (e: Entry): ArtifactBody | null => (e.body.kind === 'artifact' ? e.body : null)
export const artifactKey = (b: { type: string; id: string }): string => `${b.type}:${b.id}`

/** One card per file/canvas/doc: only the latest artifact entry for each (type, id) stays, at its own position. Render-level only; the transcript keeps every version. */
export function dedupeArtifacts(entries: Entry[]): Entry[] {
  const last = new Map<string, Entry>()
  for (const e of entries) { const b = art(e); if (b) last.set(artifactKey(b), e) }
  if (last.size === 0) return entries
  return entries.filter((e) => { const b = art(e); return !b || last.get(artifactKey(b)) === e })
}

export interface ArtifactVersion { version?: number; at: number }

/** Every write of one artifact, oldest first, from the full (un-deduped) entries. */
export function artifactHistory(entries: Entry[], type: string, id: string): ArtifactVersion[] {
  return entries.flatMap((e) => { const b = art(e); return b && b.type === type && b.id === id ? [{ version: b.version, at: e.createdAt }] : [] })
}

/** File and doc artifacts render as compact cards; consecutive ones share a wrapping row. */
export const isDocCard = (e: Entry): boolean => e.body.kind === 'artifact' && (e.body.type === 'file' || e.body.type === 'doc')
/** Fold runs of 2+ flagged nodes into one `.doc-cards` row; everything else passes through. */
export function foldCards(nodes: ReactNode[], flags: boolean[], row: (key: string, kids: ReactNode[]) => ReactNode): ReactNode[] {
  const out: ReactNode[] = []
  for (let i = 0; i < nodes.length; i++) {
    let j = i
    while (flags[j + 1] && flags[i]) j++
    if (j > i) { out.push(row(`cards-${i}`, nodes.slice(i, j + 1))); i = j } else out.push(nodes[i])
  }
  return out
}
