export interface About { name: string; basedIn: string; does: string }
export const FIELD_MAX = 100 // keeps "Label: value" under the 280-byte memory-note cap even for multi-byte text
const LABELS = [['name', 'Name: '], ['basedIn', 'Based in: '], ['does', 'Does: ']] as const

/** One shared-owner-memory note per filled field. */
export const ownerNotes = (a: About): string[] =>
  LABELS.flatMap(([k, label]) => { const v = a[k].trim().slice(0, FIELD_MAX).trim(); return v ? [label + v] : [] })

/** Prefill for a replay from the stored shared notes; other notes are ignored (and never touched). */
export function parseOwnerNotes(lines: string[]): About {
  const out: About = { name: '', basedIn: '', does: '' }
  for (const [k, label] of LABELS) out[k] = lines.find((l) => l.startsWith(label))?.slice(label.length) ?? ''
  return out
}

/** Notes to write: those not already stored, so replaying never duplicates. */
export const newNotes = (a: About, have: string[]): string[] => ownerNotes(a).filter((n) => !have.includes(n))
