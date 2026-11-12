import { cap } from '../util.js'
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
  return { body: ls.slice(a - 1, Math.max(a - 1, b)).join('\n'), note: `lines ${a}-${Math.max(a - 1, b)} of ${ls.length}${heading ? `, section "${String(i.heading)}"` : ''}` }
}

/** from/to only (no heading), for the raw readers box_read_file and host_read_file. */
export const LINE_PROPS = { from: RANGE_PROPS.from, to: RANGE_PROPS.to }

/** A raw file read: the from/to slice under a `lines a-b of N` header, or the whole text. When the output cap cuts it, say how long the file is and how to read a part. */
export function readRaw(text: string, i: Record<string, unknown>): string {
  const { body, note } = readRange(text, i)
  const out = cap(body)
  if (note) return `${note}\n${out}`
  return out === body ? out : `[cut: the file has ${text.split('\n').length} lines; read a part with from and to]\n${out}`
}
