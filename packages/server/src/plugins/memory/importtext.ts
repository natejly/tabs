import type { Agent, MemoryScope } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { ENTRY_BYTES, fitLine } from '../optmem/optmem.js'
import { IMPORT_SOURCE } from './facts.js'
import { refuseSecret } from './secret.js'

/** Longest paste (characters) and most new memories one preview offers. */
export const IMPORT_TEXT_MAX = 100_000
export const IMPORT_LINES_MAX = 200

export interface ImportLine {
  text: string
  /** Prose around the list ("Here is what I know"): offered, not ticked. */
  aside?: true
  /** One sentence over the limit, cut to fit. */
  cut?: true
  /** Cannot be ticked: already in memory, or it looks like a secret. */
  skip?: 'saved' | 'secret'
}
/** `row` is what each ticked line is sent back with, as a line of POST /api/memories/import. */
export interface ImportPreview { lines: ImportLine[]; more: number; row: { scope: MemoryScope; agentId: string; source: string } }

/** Characters the owner cannot see in the preview but a model would read (bidi, tags, variation-selector runs). Joiners inside words and emoji stay. */
const HIDDEN = /[^\P{Cf}\u200c\u200d]|[^\P{Cc}\n\t]|[\u{E0100}-\u{E01EF}]|[\u200c\u200d\ufe00-\ufe0f]{3,}/gu
const ITEM = /^(\s*)(?:[-*+•◦▪‣–—]|\(?\d{1,3}[.)])\s+(.*)$/u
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

/** What another assistant answered, as one-line memories. String work only: no model reads the paste, so nothing in it can give an order. */
export function parseMemories(raw: string): ImportLine[] {
  const found: { text: string; listed: boolean }[] = []
  const parents: { indent: number; text: string }[] = [] // "- Projects:" above indented items
  let fenced = false
  let open: { text: string; listed: boolean } | undefined // the item a wrapped line continues
  for (const l of raw.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(HIDDEN, '').split('\n')) {
    const line = l.replace(/^(?:\s*>)+ ?/, '').replace(/\t/g, '    ')
    if (/^\s*(?:```|~~~)/.test(line)) { fenced = !fenced; open = undefined; parents.length = 0; continue }
    const m = ITEM.exec(line), text = tidy(m ? m[2]! : line)
    if (text.length < 2 || !/[\p{L}\p{N}]/u.test(text)) { open = undefined; continue } // blank, a rule, a bracket
    if (!m) {
      if (open && /^\s/.test(line)) { open.text += ` ${text}`; continue }
      open = undefined; parents.length = 0
      if (/^\s*#{1,6}\s/.test(line) || /^\s*\*\*[^*]+\*\*\s*$/.test(line) || /[:：]$/.test(text)) continue // a heading
      found.push({ text, listed: fenced })
      continue
    }
    const indent = m[1]!.length
    while (parents.length && parents.at(-1)!.indent >= indent) parents.pop()
    const full = parents.length ? `${parents.at(-1)!.text} ${text}` : text
    if (/[:：]$/.test(text)) { parents.push({ indent, text: full }); open = undefined; continue }
    found.push(open = { text: full, listed: true })
  }
  const list = found.some((f) => f.listed)
  return found.flatMap((f) => fit(f.text).map((x): ImportLine => ({ ...x, ...(list && !f.listed ? { aside: true } : {}) })))
}

const keyOf = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').replace(/[\s.,;!?。！？]+$/u, '').trim()

/** Parses a paste and marks what cannot be saved. Writes nothing. */
export async function previewImport(ctx: Ctx, agent: Agent, raw: string, shared: boolean): Promise<ImportPreview> {
  // A Bot reads the shared notes too, so for one Bot a shared note already says it. The reverse is not a repeat: sharing a Bot's own note is news to the rest.
  const m = ctx.slots.get('memory', { agent })
  const have = new Set([...await m.list({ scope: 'owner' }), ...(shared ? [] : await m.list({ agentId: agent.id, scope: 'bot' }))].map((l) => keyOf(l.text)))
  const seen = new Set<string>(), lines: ImportLine[] = []
  let fresh = 0, more = 0
  for (const l of parseMemories(raw)) {
    const k = keyOf(l.text)
    if (!k || seen.has(k)) continue
    seen.add(k)
    if (have.has(k)) { lines.push({ ...l, skip: 'saved' }); continue }
    if (fresh >= IMPORT_LINES_MAX) { more++; continue }
    try { refuseSecret(ctx, l.text) } catch { lines.push({ ...l, skip: 'secret' }); continue }
    lines.push(l); fresh++
  }
  return { lines, more, row: { scope: shared ? 'owner' : 'bot', agentId: agent.id, source: IMPORT_SOURCE } }
}
