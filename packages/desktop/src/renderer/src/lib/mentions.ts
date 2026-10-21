import type { MentionChip } from '@grokbot/protocol'

export type MentionKind = 'bot' | 'crew' | 'everyone'
/** One row of the @ picker. */
export interface MentionOption { kind: MentionKind; id: string; name: string; /** Bot/crew colour, for the avatar. */ color?: string }
type Named = { id: string; name: string; archived?: boolean; kind?: string; color?: string }

export const EVERYONE = 'everyone'
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '')
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The `@word` the caret sits right after (word starts at line start or after whitespace), or null. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const m = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))
  return m ? { start: caret - m[1]!.length - 1, query: m[1]! } : null
}

/** 3 = name starts with the query, 2 = a word in the name does, 1 = contains it, 0 = no match. Spaces are ignored. */
function score(name: string, query: string): number {
  const q = norm(query)
  if (!q) return 1
  const n = norm(name)
  if (n.startsWith(q)) return 3
  if (name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))) return 2
  return n.includes(q) ? 1 : 0
}

/**
 * Ranked, filtered picker rows. Bots exclude the chat's own Bot and archived ones; inside a crew thread (`crewId`) Bots are the crew's members
 * (when `memberIds` is given), the crew itself is left out and "@everyone" is offered. Empty query keeps Bots, then crews, in given order.
 */
export function mentionOptions(
  bots: Named[], crews: Named[], query: string,
  opts: { self?: string; crewId?: string; memberIds?: string[] } = {},
): MentionOption[] {
  const all: MentionOption[] = []
  if (opts.crewId) all.push({ kind: 'everyone', id: EVERYONE, name: EVERYONE })
  for (const b of bots) {
    if (b.id === opts.self || b.archived || b.kind === 'room') continue
    if (opts.crewId && opts.memberIds && !opts.memberIds.includes(b.id)) continue
    all.push({ kind: 'bot', id: b.id, name: b.name, color: b.color })
  }
  for (const c of crews) if (c.id !== opts.crewId) all.push({ kind: 'crew', id: c.id, name: c.name, color: c.color })
  return all
    .map((o, i) => ({ o, i, s: score(o.name, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.o)
}

/** Replace the `@query` at the caret with `@Name ` and return the chip to store with the message. */
export function applyMention(text: string, caret: number, option: MentionOption): { text: string; caret: number; chip: MentionChip } {
  const q = mentionQuery(text, caret)
  const start = q ? q.start : caret
  const ins = `@${option.name} `
  return {
    text: text.slice(0, start) + ins + text.slice(caret),
    caret: start + ins.length,
    chip: { type: 'mention', id: option.id, name: option.name },
  }
}

const mentionRe = (names: string[]) =>
  new RegExp(`(?<![\\w@])@(${[...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![\\w])`, 'gi')

/** Chips whose `@Name` is still in the text (a deleted mention drops its chip); one per id. */
export function chipsFor(text: string, chips: MentionChip[]): MentionChip[] {
  const seen = new Set<string>()
  return chips.filter((c) => {
    if (seen.has(c.id) || !mentionRe([c.name]).test(text)) return false
    seen.add(c.id)
    return true
  })
}

export type MentionSegment = { text: string } | { mention: string }

/** Split text into plain runs and `@Name` mentions (longest name first, whole word, case-insensitive; `@everyone` always counts). */
export function tokenizeMentions(text: string, names: string[]): MentionSegment[] {
  const list = [...new Set([...names.filter(Boolean), EVERYONE])]
  const byLower = new Map(list.map((n) => [n.toLowerCase(), n]))
  const re = mentionRe(list)
  const out: MentionSegment[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) })
    out.push({ mention: byLower.get(m[1]!.toLowerCase()) ?? m[1]! })
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}
