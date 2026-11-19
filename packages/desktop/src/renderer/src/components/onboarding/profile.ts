export interface About { name: string; basedIn: string; does: string }
export const FIELD_MAX = 100 // characters; the 280-byte note cap is enforced separately in ownerNotes
const NOTE_BYTES = 280
const LABELS = [['name', 'Name: '], ['basedIn', 'Based in: '], ['does', 'Does: ']] as const

/** One shared-owner-memory note per filled field. */
export const ownerNotes = (a: About): string[] =>
  LABELS.flatMap(([k, label]) => {
    // one line, whole code points, and within the server's byte cap (CJK is 3 bytes a char)
    const cs = Array.from(a[k].replace(/\s+/g, ' ').trim()).slice(0, FIELD_MAX)
    while (cs.length && new TextEncoder().encode(label + cs.join('')).length > NOTE_BYTES) cs.pop()
    const v = cs.join('').trim()
    return v ? [label + v] : []
  })

/** Prefill for a replay from the stored shared notes; other notes are ignored (and never touched). */
export function parseOwnerNotes(lines: string[]): About {
  const out: About = { name: '', basedIn: '', does: '' }
  for (const [k, label] of LABELS) out[k] = lines.find((l) => l.startsWith(label))?.slice(label.length) ?? ''
  return out
}

/** Notes to write: those not already stored, so replaying never duplicates. */
export const newNotes = (a: About, have: string[]): string[] => ownerNotes(a).filter((n) => !have.includes(n))
