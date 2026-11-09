import crypto from 'node:crypto'
import { HIDDEN } from '@boathouse/protocol'

/** Per Bot: SHA-256 of each imported cookie value of 16+ chars, and the lengths seen. No plaintext is kept, so nothing here can leak a value. */
const sets = new Map<string, { hashes: Set<string>; lens: Set<number> }>()
const MIN = 16
const sha = (s: string): string => crypto.createHash('sha256').update(s).digest('hex')

const PIECE = /[A-Za-z0-9._~%+/=-]{16,}/g
export function feed(agentId: string, values: Iterable<string>): void {
  const add = (v: string) => {
    const s = sets.get(agentId) ?? sets.set(agentId, { hashes: new Set(), lens: new Set() }).get(agentId)!
    s.hashes.add(sha(v)); s.lens.add(v.length)
  }
  for (const v of values) {
    if (v.length < MIN) continue // shorter values would hide ordinary words
    add(v)
    // A value with quotes, braces or spaces shows up on a page split into token-like runs: track those pieces too.
    if (!/^[A-Za-z0-9._~%+/=-]+$/.test(v)) for (const p of v.match(PIECE) ?? []) add(p)
  }
}
export const drop = (agentId: string): void => void sets.delete(agentId)
/** Tests: what the module holds for a Bot. */
export const held = (agentId: string): { hashes: string[]; lens: number[] } | undefined => { const s = sets.get(agentId); return s && { hashes: [...s.hashes], lens: [...s.lens] } }

const RUN = /[A-Za-z0-9._~%+/=-]{16,}/g
/** A value can start at a run's start or right after one of these (`name=VALUE`, `/path/VALUE`, `a-VALUE`...). & : ; , already end a run. */
const AFTER = new Set(['=', '/', '-', '.', '_'])
/** Work per run is bounded so a hostile megabyte of `a=a=a=...` can't stall the server. */
const MAX_STARTS = 2000

/** `text` with every imported cookie value replaced by HIDDEN: a whole token-like run, or a known-length piece starting at a boundary in a run. Free when the Bot has none. */
export function scrubText(agentId: string, text: string): string {
  const s = sets.get(agentId)
  if (!s || text.length < MIN) return text
  const lens = [...s.lens].sort((a, b) => b - a)
  return text.replace(RUN, (run) => {
    if (s.lens.has(run.length) && s.hashes.has(sha(run))) return HIDDEN
    let out = '', at = 0, tried = 0
    for (let i = 0; i < run.length && tried < MAX_STARTS; i++) {
      if (i < at || run[i] === '=' || (i > 0 && !AFTER.has(run[i - 1]!))) continue
      tried++
      const L = lens.find((n) => i + n <= run.length && s.hashes.has(sha(run.slice(i, i + n))))
      if (L) { out += run.slice(at, i) + HIDDEN; at = i + L }
    }
    return at ? out + run.slice(at) : run
  })
}
