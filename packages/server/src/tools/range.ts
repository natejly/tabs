import { cap, CUT_RESULT, MAX_OUTPUT } from '../util.js'
import { optNum, S } from './types.js'

/** Input schema bits shared by every ranged reader (file_read, canvas_read, document_read). */
export const RANGE_PROPS = {
  from: { type: 'number', description: 'First line (1-based)' },
  to: { type: 'number', description: 'Last line (inclusive)' },
  heading: S('Read only the section under this heading (markdown "#" or html <h1>-<h6>); matched case-insensitively'),
}

/** `pages` like "3" or "1-5" (1-based), as host_read_pdf and attachment_read. */
export const pageRange = (v: string): [number, number] => {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(v)
  const from = Number(m?.[1]), to = Number(m?.[2] ?? m?.[1])
  if (!m || from < 1 || to < from) throw new Error('pages looks like "3" or "1-5"')
  return [from, to]
}

const headingOf = (line: string): { level: number; title: string } | undefined => {
  const md = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
  if (md) return { level: md[1]!.length, title: md[2]! }
  const h = /<h([1-6])\b[^>]*>(.*?)<\/h\1>/i.exec(line)
  return h ? { level: Number(h[1]), title: h[2]!.replace(/<[^>]+>/g, '').trim() } : undefined
}

const linesOf = (a: number, b: number, all: number): string => `lines ${a}-${b} of ${all}`

/** The requested slice of `text` with a header line saying what it is. Without from/to/heading: the whole text, no header. Throws a tool-style error for an unknown heading. */
export function readRange(text: string, i: Record<string, unknown>): { body: string; note?: string } {
  const from = optNum(i.from), to = optNum(i.to)
  const heading = typeof i.heading === 'string' && i.heading.trim() ? i.heading.trim().toLowerCase() : undefined
  if (from === undefined && to === undefined && !heading) return { body: text }
  const ls = text.split('\n')
  let a = Math.max(1, Math.floor(from ?? 1)), b = Math.min(ls.length, Math.floor(to ?? ls.length))
  if (heading) {
    const hs = ls.flatMap((l, n) => { const h = headingOf(l); return h ? [{ ...h, n: n + 1 }] : [] })
    const k = hs.findIndex((h) => h.title.toLowerCase() === heading) >= 0 ? hs.findIndex((h) => h.title.toLowerCase() === heading) : hs.findIndex((h) => h.title.toLowerCase().includes(heading))
    if (k < 0) throw new Error(`No heading "${String(i.heading)}". Headings: ${hs.slice(0, 40).map((h) => h.title).join(' | ') || 'none (use from/to)'}`)
    const next = hs.slice(k + 1).find((h) => h.level <= hs[k]!.level)
    a = hs[k]!.n
    b = next ? next.n - 1 : ls.length
  }
  return { body: ls.slice(a - 1, Math.max(a - 1, b)).join('\n'), note: `${linesOf(a, Math.max(a - 1, b), ls.length)}${heading ? `, section "${String(i.heading)}"` : ''}` }
}

/** `ToolDef.noCut` of every ranged reader. */
export const READ_LESS = 'Read fewer lines at a time with from and to.'

/** A whole-file write of what a script got from a reader without looking at it: a long file's cut copy, a part of one, or the error that came instead. The file would be replaced with that. */
export function refuseCutCopy(tool: string, content: string): void {
  const reader = tool.replace('write', 'read'), instead = `Change the file in place with ${tool.replace('write', 'edit')}, or use the shell.`
  if (CUT_HEAD.test(content) || content.startsWith(`${CUT_RESULT}\n`) || CUT_FILE.test(content)) throw new Error(`${tool} failed because the text is a cut copy or a part of a file (the reader's own line is still on it), and writing it would lose the rest. ${instead}`)
  if (new RegExp(`^ERROR: ${reader}: .* one (?:call|read) returns at most ${MAX_OUTPUT} characters`, 'm').test(content)) throw new Error(`${tool} failed because the text has an error of ${reader} in it where a part of the file should be. ${instead}`)
}
const CUT_HEAD = /^(?:\[cut: the file has \d+ lines; read a part with from and to\]|lines \d+-\d+ of \d+)\n/
/** The last line of a read that stopped at the size limit (Sandbox.readFile). */
export const CUT_FILE = /\n\[truncated: only the first \d+ MB of this file is shown\]$/

/** from/to only (no heading), for the raw readers box_read_file and host_read_file. */
export const LINE_PROPS = { from: RANGE_PROPS.from, to: RANGE_PROPS.to }

/**
 * A raw file read: the from/to slice under a `lines a-b of N` header, or the whole text. When the output cap cuts the whole text, say how long the file is and how to read a part.
 * A slice over the cap is an error: a script takes the lines it named as they are, and a header it strips could not warn it that the middle is missing.
 */
export function readRaw(tool: string, text: string, i: Record<string, unknown>): string {
  const num = (k: 'from' | 'to'): number | undefined => {
    const v = i[k]
    if (v === undefined || v === null || v === '') return undefined
    const n = typeof v === 'string' && v.trim() ? Number(v) : v
    if (typeof n !== 'number' || !Number.isInteger(n)) throw new Error(`${tool} failed because ${k} must be a whole line number (1-based).`)
    return n
  }
  const from = num('from'), to = num('to'), lines = text.split('\n').length
  if (from !== undefined && from < 1) throw new Error(`${tool} failed because from must be 1 or more (lines are 1-based).`)
  if (from !== undefined && to !== undefined && to < from) throw new Error(`${tool} failed because to (${to}) is before from (${from}).`)
  if (from !== undefined && from > lines) throw new Error(`${tool} failed because from ${from} is past the end: the file has ${lines} lines.`)
  if (to !== undefined && to < 1) throw new Error(`${tool} failed because to must be 1 or more (lines are 1-based).`)
  const { body, note } = readRange(text, { from, to })
  const out = note ? `${note}\n${body}` : body // the header counts: a script's copy of the whole is cut at the limit
  if (out.length <= MAX_OUTPUT) return out
  if (!note) return `[cut: the file has ${lines} lines; read a part with from and to]\n${cap(body)}`
  const first = from ?? 1
  let fits = 0, size = 0
  for (const l of body.split('\n')) { if ((size += l.length + 1) + linesOf(first, first + fits, lines).length > MAX_OUTPUT) break; fits++ }
  throw new Error(`${tool} failed because ${note} are ${body.length} characters, and one read returns at most ${MAX_OUTPUT} characters with its header line. ${fits ? `Read them in parts: from ${first} to ${first + fits - 1} fits.` : `Line ${first} alone is too long for that, so read it with the shell.`}`)
}
