import type { Entry } from '@boathouse/protocol'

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
