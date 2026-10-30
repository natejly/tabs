import crypto from 'node:crypto'
import { HIDDEN } from '@boathouse/protocol'

/** Per Bot: SHA-256 of each imported cookie value of 16+ chars, and the lengths seen. No plaintext is kept, so nothing here can leak a value. */
const sets = new Map<string, { hashes: Set<string>; lens: Set<number> }>()
const MIN = 16
const sha = (s: string): string => crypto.createHash('sha256').update(s).digest('hex')

export function feed(agentId: string, values: Iterable<string>): void {
  for (const v of values) {
    if (v.length < MIN) continue // shorter values would hide ordinary words
    const s = sets.get(agentId) ?? sets.set(agentId, { hashes: new Set(), lens: new Set() }).get(agentId)!
    s.hashes.add(sha(v)); s.lens.add(v.length)
  }
}
export const drop = (agentId: string): void => void sets.delete(agentId)
/** Tests: what the module holds for a Bot. */
export const held = (agentId: string): { hashes: string[]; lens: number[] } | undefined => { const s = sets.get(agentId); return s && { hashes: [...s.hashes], lens: [...s.lens] } }

const RUN = /[A-Za-z0-9._~%+/=-]{16,}/g
/** `name=VALUE` and `a=1&b=VALUE`: a value can also start right after one of these. (& : ; , end a run, so only `=` is ever inside one.) */
const AFTER = new Set(['=', '&', ':', ';', ','])

/** `text` with every imported cookie value replaced by HIDDEN: a whole token-like run, or a known-length piece starting at the run start or after `=`. Free when the Bot has none. */
export function scrubText(agentId: string, text: string): string {
  const s = sets.get(agentId)
  if (!s || text.length < MIN) return text
  const lens = [...s.lens].sort((a, b) => b - a)
  return text.replace(RUN, (run) => {
    if (s.hashes.has(sha(run))) return HIDDEN
    let out = '', at = 0
    for (let i = 0; i < run.length; i++) {
      if (i < at || (i > 0 && !AFTER.has(run[i - 1]!))) continue
      const L = lens.find((n) => i + n <= run.length && s.hashes.has(sha(run.slice(i, i + n))))
      if (L) { out += run.slice(at, i) + HIDDEN; at = i + L }
    }
    return at ? out + run.slice(at) : run
  })
}
