import type { Agent, MemoryScope } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { ENTRY_BYTES, fitLine } from '../optmem/optmem.js'
import { hiddenSource, IMPORT_SOURCE } from './facts.js'
import { refuseSecret } from './secret.js'

/** Longest paste (characters) and most new memories one preview offers. */
export const IMPORT_TEXT_MAX = 100_000
export const IMPORT_LINES_MAX = 200

export interface ImportLine {
  text: string
  /** Prose around the list ("Here is what I know") or a label with nothing under it: offered, not ticked. */
  aside?: true
  /** One sentence over the limit, cut to fit. */
  cut?: true
  /** Cannot be ticked: already in memory, or it looks like a secret. */
  skip?: 'saved' | 'secret'
}
/** `next`: where the next part of a long paste starts (`from`), when `more` new lines did not fit. `row` is what each ticked line is sent back with, as a line of POST /api/memories/import. */
export interface ImportPreview { lines: ImportLine[]; more: number; next?: number; row: { scope: MemoryScope; agentId: string; source: string } }

/** Characters the owner cannot see in the preview but a model would read (bidi, tags, variation-selector runs). Joiners inside words and emoji stay. */
const HIDDEN = /[^\P{Cf}\u200c\u200d]|[^\P{Cc}\n\t]|[\u{E0100}-\u{E01EF}]|[\u200c\u200d\ufe00-\ufe0f]{3,}/gu
const ITEM = /^(\s*)(?:[-*+•◦▪‣–—]|\(?\d{1,3}[.)])\s+(.*)$/u
/** Something a memory can say: a letter, a number, a currency sign, a flag or an emoji. Not a rule, a bracket or a lone bullet (▪ ▶ and the like count as emoji to Unicode). */
const CONTENT = /[\p{L}\p{N}\p{Sc}\p{RI}]|(?![\u25a0-\u25ff])\p{Extended_Pictographic}/u
const bytes = (s: string) => Buffer.byteLength(s)

const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim()
  .replace(/^\[[ xX]\] /, '')
  .replace(/\*\*([^*]+)\*\*/g, '$1')
  .replace(/^["“]([^"“”]*)["”],?$/, '$1')
  .trim()

/** At most ENTRY_BYTES each: a longer line is split between sentences, and only a single sentence over the limit is cut. */
function fit(text: string): { text: string; cut?: true }[] {
  if (bytes(text) <= ENTRY_BYTES) return [{ text }]
  const out: { text: string; cut?: true }[] = []
  let cur = ''
  for (const s of text.split(/(?<=[.!?;])\s+|(?<=[。！？；])/u)) {
    const next = cur ? `${cur} ${s}` : s
    if (bytes(next) <= ENTRY_BYTES) { cur = next; continue }
    if (cur) out.push({ text: cur })
    cur = ''
    if (bytes(s) <= ENTRY_BYTES) cur = s
    else out.push({ text: fitLine(s).text, cut: true })
  }
  if (cur) out.push({ text: cur })
  return out
}

/** A label is repeated on every item under it, so it may take half a memory; a longer one is an item of its own. */
const LABEL_BYTES = ENTRY_BYTES / 2
interface Label { indent: number; text: string; used?: true }

/** A code fence that shares its line with text ("```Lives in Denver", "Has two cats```") goes on a line of its own; "```json" is only a fence. */
function splitFence(line: string): string[] {
  const s = line.trimEnd(), lead = /^\s*(?:`{3,}|~{3,})/.exec(s)?.[0] ?? ''
  let body = s.slice(lead.length)
  const tail = body.endsWith('```') || body.endsWith('~~~')
  if (tail) { const c = body.at(-1); let n = body.length; while (body[n - 1] === c) n--; body = body.slice(0, n) }
  if ((!lead && !tail) || /`{3}|~{3}/.test(body)) return [line] // no fence, or code inside a sentence
  const text = body.trim() && (tail || !/^\s*[\w+#.-]+$/.test(body)) ? [body] : []
  return [...(lead ? ['```'] : []), ...text, ...(tail ? ['```'] : [])]
}

/** What another assistant answered, as one-line memories. String work only: no model reads the paste, so nothing in it can give an order. */
export function parseMemories(raw: string): ImportLine[] {
  const found: { text: string; listed: boolean; label?: Label }[] = []
  const parents: Label[] = [] // "- Projects:" above indented items
  let fenced = false
  let open: { text: string } | undefined // the item a wrapped line continues
  const lines = raw.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(HIDDEN, '').split('\n').flatMap((l) => splitFence(l.replace(/^(?:\s*>)+ ?/, '').replace(/\t/g, '    ')))
  for (const line of lines) {
    if (line === '```') { fenced = !fenced; open = undefined; parents.length = 0; continue }
    const m = ITEM.exec(line), text = tidy(m ? m[2]! : line)
    if (!CONTENT.test(text)) { open = undefined; continue } // blank, a rule, a bracket
    const indent = m ? m[1]!.length : line.length - line.trimStart().length
    if (!m) {
      if (open && indent) { open.text += ` ${text}`; continue }
      const title = /^\s*#{1,6}\s/.test(line)
      if (title || !parents.length || indent <= parents[0]!.indent) { // not under a label
        open = undefined; parents.length = 0
        if (title || /^\s*\*\*[^*]+\*\*\s*$/.test(line) || /[:：]$/.test(text)) continue // a heading
        found.push({ text, listed: fenced })
        continue
      }
    }
    while (parents.length && parents.at(-1)!.indent >= indent) parents.pop()
    const label = parents.at(-1), full = label ? `${label.text} ${text}` : text
    if (label) label.used = true
    if (/[:：]$/.test(text) && bytes(full) <= LABEL_BYTES) {
      const own: Label = { indent, text: full }
      parents.push(own); found.push({ text: full, listed: true, label: own }); open = undefined
      continue
    }
    const item = { text: full, listed: true }
    found.push(item)
    open = m ? item : undefined
  }
  const list = found.some((f) => f.listed)
  return found.filter((f) => !f.label?.used).flatMap((f) => fit(f.text).map((x): ImportLine => ({ ...x, ...(f.label || (list && !f.listed) ? { aside: true } : {}) })))
}

const keyOf = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').replace(/[\s.,;!?。！？]+$/u, '').trim()

/** Parses a paste and marks what cannot be saved. Writes nothing. `from`: the `next` of the part before, so a line the owner already passed on is not offered again. */
export async function previewImport(ctx: Ctx, agent: Agent, raw: string, shared: boolean, from = 0): Promise<ImportPreview> {
  // A Bot reads the shared notes too, so for one Bot a shared note already says it. The reverse is not a repeat: sharing a Bot's own note is news to the rest.
  // A note whose source hides it from the Bot's prompt says nothing there, so it is no repeat either.
  const m = ctx.slots.get('memory', { agent })
  const have = new Set([...await m.list({ scope: 'owner' }), ...(shared ? [] : await m.list({ agentId: agent.id, scope: 'bot' }))].filter((l) => !hiddenSource(l.source)).map((l) => keyOf(l.text)))
  const seen = new Set<string>(), lines: ImportLine[] = []
  let fresh = 0, more = 0, next: number | undefined
  for (const l of parseMemories(raw)) {
    const k = keyOf(l.text)
    if (!k || seen.has(k)) continue
    const at = seen.size
    seen.add(k)
    if (at < from) continue
    const saved = have.has(k)
    if (!saved && fresh >= IMPORT_LINES_MAX) { next ??= at; more++; continue }
    if (next !== undefined) continue
    if (saved) { lines.push({ ...l, skip: 'saved' }); continue }
    try { refuseSecret(ctx, l.text) } catch { lines.push({ ...l, skip: 'secret' }); continue }
    lines.push(l); fresh++
  }
  return { lines, more, ...(next !== undefined ? { next } : {}), row: { scope: shared ? 'owner' : 'bot', agentId: agent.id, source: IMPORT_SOURCE } }
}
