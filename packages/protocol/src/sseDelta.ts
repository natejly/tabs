import type { Entry } from './index.js'

/** Query param a client passes on /events to opt in to delta frames. Clients without it (iOS, mobile, older desktop) get exactly the full `entry` frames. */
export const SSE_ENC_PARAM = 'enc'
export const SSE_ENC_DELTA = 'delta'
/** Event name of a delta frame; never sent unless the client opted in. */
export const SSE_ENTRY_DELTA = 'entrydelta'

/** An entry that only grew by appending to one top-level string field of its body. `base` is the updatedSeq the client must hold; `from` is the field's length it must hold. */
export interface EntryDelta { entryId: string; agentId: string; base: number; updatedSeq: number; field: string; from: number; append: string }

type Rec = Record<string, unknown>

/** Deep JSON equality for plain data (entry bodies are JSON). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a as Rec), kb = Object.keys(b as Rec)
  if (ka.length !== kb.length) return false
  for (const k of ka) if (!(k in (b as Rec)) || !same((a as Rec)[k], (b as Rec)[k])) return false
  return true
}

/**
 * Generic "a string field grew by append" diff, with no knowledge of entry kinds: the streamed text of a reply, a thinking summary or a
 * tool's live output all look the same. Returns null (send a full frame) unless everything except updatedSeq is identical and exactly one
 * top-level body string field extends its previous value. Keeping to one field keeps the frame and the client's check trivial.
 */
export function diffEntry(prev: Entry, next: Entry): EntryDelta | null {
  if (prev.entryId !== next.entryId || next.updatedSeq <= prev.updatedSeq) return null
  if (prev.seq !== next.seq || prev.agentId !== next.agentId || prev.sessionId !== next.sessionId || prev.authorAgentId !== next.authorAgentId || prev.createdAt !== next.createdAt) return null
  const pb = prev.body as unknown as Rec, nb = next.body as unknown as Rec
  const keys = Object.keys(nb)
  if (keys.length !== Object.keys(pb).length) return null
  let grown: string | null = null
  for (const k of keys) {
    const p = pb[k], n = nb[k]
    if (typeof p === 'string' && typeof n === 'string' && n.length > p.length && n.startsWith(p)) {
      if (grown) return null
      grown = k
    } else if (!(k in pb) || !same(p, n)) return null
  }
  if (!grown) return null
  const from = (pb[grown] as string).length
  return { entryId: next.entryId, agentId: next.agentId, base: prev.updatedSeq, updatedSeq: next.updatedSeq, field: grown, from, append: (nb[grown] as string).slice(from) }
}

/** The full entry a delta produces from the one the client holds, or null when the base does not match (never guess: the caller resyncs). */
export function applyEntryDelta(held: Entry | undefined, d: EntryDelta): Entry | null {
  if (!held || held.entryId !== d.entryId || held.updatedSeq !== d.base) return null
  const cur = (held.body as unknown as Rec)[d.field]
  if (typeof cur !== 'string' || cur.length !== d.from) return null
  return { ...held, updatedSeq: d.updatedSeq, body: { ...held.body, [d.field]: cur + d.append } as Entry['body'] }
}
