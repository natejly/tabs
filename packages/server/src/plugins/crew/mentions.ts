import type { MentionChip } from '@boathouse/protocol'

export interface Named { id: string; name: string }

/**
 * Who a message tags: `@Name` (a name from `known`, longest match, case-insensitive, whole word) and `@everyone`, in the order they appear,
 * then any picker chips the text did not already show. Pure.
 */
export function mentionedIds(text: string, known: Named[], chips: MentionChip[] = []): { ids: string[]; everyone: boolean } {
  const byLen = [...known].sort((a, b) => b.name.length - a.name.length)
  const ids: string[] = []
  let everyone = false
  const word = /[\p{L}\p{N}_]/u
  for (let i = text.indexOf('@'); i >= 0; i = text.indexOf('@', i + 1)) {
    if (i > 0 && word.test(text[i - 1]!)) continue // an email address, not a tag
    const rest = text.slice(i + 1).toLowerCase()
    const hit = (n: string) => rest.startsWith(n.toLowerCase()) && !word.test(rest[n.length] ?? ' ')
    if (hit('everyone')) { everyone = true; continue }
    const m = byLen.find((k) => k.name && hit(k.name))
    if (m && !ids.includes(m.id)) ids.push(m.id)
  }
  for (const c of chips) if (!ids.includes(c.id) && known.some((k) => k.id === c.id)) ids.push(c.id)
  return { ids, everyone }
}

const FILLER = new Set(['ok', 'okay', 'please', 'pls', 'everyone', 'everybody', 'all', 'guys', 'team', 'now', 'thanks', 'thx', 'you'])
const STOPS = new Set(['stop', 'stop it', 'stop talking', 'stop replying', 'stop responding', 'stop chatting', 'quiet', 'be quiet', 'quiet down', 'quiet please', 'halt', 'hush', 'shush', 'enough', 'enough already', 'thats enough', 'that is enough', 'stand down', 'shut up'])
/** Is this owner message only a request to stop the room? Tight on purpose: a short message made of nothing but a stop phrase (after @tags, punctuation and filler words like "everyone" or "please"). */
export function isStop(text: string): boolean {
  const w = text.toLowerCase().replace(/@\S+/g, ' ').replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean)
  if (!w.length || w.length > 8) return false
  const core = w.filter((x) => !FILLER.has(x)).join(' ')
  return STOPS.has(core)
}
