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
