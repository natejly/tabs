import type { ChunkKind } from '../../slots.js'
import { CODE_EXT, extOf } from '../../uploads/detect.js'

export interface Chunk { text: string; meta: Record<string, unknown> }
export const TARGET = 1200
export const CAP = 2000
const WINDOW_LINES = 60
const WINDOW_MS = 120_000
const SHEET_ROWS = 20
const DEF = /^(export |function |class |def |fn |pub |func |const |let |var |#|@)/

export function chunkKindOf(name: string, fileKind?: string): ChunkKind {
  const k = fileKind && ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'markdown', 'md'].includes(fileKind) ? fileKind : extOf(name)
  if (k === 'md' || k === 'markdown') return 'markdown'
  if (k === 'pdf' || k === 'docx') return k
  if (k === 'pptx') return 'text'
  if (k === 'xlsx' || k === 'csv') return 'sheet'
  return CODE_EXT.has(extOf(name)) ? 'code' : 'text'
}

interface Unit { text: string; line: number }
/** llama-server runs -c 2048: leave room for its special tokens. A non-ASCII character can be a whole token (CJK), ASCII about a quarter of one. */
const TOKEN_CAP = 1800
/** Length of the longest prefix of `s` (at most `max` chars) whose token estimate fits TOKEN_CAP. */
function fit(s: string, max: number): number {
  let t = 0
  for (let i = 0; i < Math.min(s.length, max); i++) { t += s.charCodeAt(i) > 0x7f ? 1 : 0.25; if (t > TOKEN_CAP) return i }
  return Math.min(s.length, max)
}
/** Cut `s` into pieces of at most `max` chars (and TOKEN_CAP estimated tokens), preferring a break at whitespace. */
function hardSplit(s: string, max: number): string[] {
  const out: string[] = []
  while (s.length > max || fit(s, max) < s.length) {
    const lim = fit(s, max)
    const sp = s.lastIndexOf(' ', lim)
    const at = sp > lim * 0.6 ? sp : lim
    out.push(s.slice(0, at))
    s = s.slice(at).trimStart()
  }
  if (s) out.push(s)
  return out
}
/** Blank-line separated paragraphs of `lines`; `line` is 1-based (`first` = number of lines[0]). */
function paras(lines: string[], first: number): Unit[] {
  const out: Unit[] = []
  let cur: string[] = [], at = 0
  const flush = () => { const t = cur.join('\n').trim(); if (t) out.push({ text: t, line: at }); cur = [] }
  lines.forEach((l, i) => { if (!l.trim()) flush(); else { if (!cur.length) at = first + i; cur.push(l) } })
  flush()
  return out
}
/** Pack units to ~TARGET chars (never over CAP incl. prefix), repeating the previous unit at the start of the next chunk. */
function pack(units: Unit[], prefix = '', sep = '\n\n'): { text: string; line: number }[] {
  const max = CAP - prefix.length
  const us = units.flatMap((u) => hardSplit(u.text, max).map((text) => ({ text, line: u.line })))
  const out: { text: string; line: number }[] = []
  let cur: Unit[] = [], len = 0
  const emit = () => { out.push({ text: prefix + cur.map((u) => u.text).join(sep), line: cur[0]!.line }) }
  for (const u of us) {
    if (cur.length && len + sep.length + u.text.length > TARGET) {
      emit()
      const last = cur[cur.length - 1]!
      cur = last.text.length + sep.length + u.text.length <= max ? [last] : []
      len = cur.length ? last.text.length : 0
    }
    len += (cur.length ? sep.length : 0) + u.text.length
    cur.push(u)
  }
  if (cur.length) emit()
  return out
}

function markdown(text: string): Chunk[] {
  const lines = text.split('\n'), out: Chunk[] = []
  const stack: string[] = []
  let sec: string[] = [], first = 1, path = '', fence = false
  const flush = () => { for (const c of pack(paras(sec, first), path ? `${path}: ` : '')) out.push({ text: c.text, meta: { line: c.line, heading: path } }); sec = [] }
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence
    const m = !fence && /^(#{1,4})\s+(.*\S)\s*$/.exec(l)
    if (m) {
      flush()
      stack.length = m[1]!.length - 1
      stack[m[1]!.length - 1] = m[2]!
      path = stack.filter(Boolean).join(' > ')
      first = i + 2
    } else sec.push(l)
  })
  flush()
  return out
}

function pdf(text: string): Chunk[] {
  const lines = text.split('\n'), out: Chunk[] = []
  let page = 1, sec: string[] = [], first = 1
  const flush = () => { for (const c of pack(paras(sec, first))) out.push({ text: c.text, meta: { page, line: c.line } }); sec = [] }
  lines.forEach((l, i) => {
    const m = /^--- page (\d+) ---\s*$/.exec(l)
    if (m) { flush(); page = Number(m[1]); first = i + 2 } else sec.push(l)
  })
  flush()
  return out
}

function sheet(text: string): Chunk[] {
  const lines = text.split('\n'), out: Chunk[] = []
  let name = '', sec: Unit[] = []
  const flush = () => {
    const rows = sec.filter((u) => u.text.trim())
    sec = []
    const h = rows.length ? Math.max(0, rows.findIndex((u) => u.text.trimStart().startsWith('|'))) : -1 // a pipe table (xlsx) or, failing that, plain CSV whose first row is the header
    const hasSep = h >= 0 && /^\|[\s:|-]+\|?\s*$/.test(rows[h + 1]?.text.trim() ?? '')
    const hd = h >= 0 ? rows.slice(h, h + (hasSep ? 2 : 1)).map((u) => u.text).join('\n') + '\n' : ''
    const keep = hd.length <= TARGET / 2 // a header too long to repeat is just data
    const head = keep ? hd : ''
    const data = h >= 0 && keep ? rows.slice(h + (hasSep ? 2 : 1)) : rows
    const max = CAP - head.length
    for (let i = 0; i < data.length;) {
      let j = i, body = ''
      while (j < data.length && j - i < SHEET_ROWS && body.length + data[j]!.text.length + 1 <= Math.min(max, 2 * TARGET)) body += (body ? '\n' : '') + data[j++]!.text
      if (j === i) body = data[j++]!.text.slice(0, max) // one row over the cap
      out.push({ text: head + body, meta: { sheet: name, line: data[i]!.line } })
      i = j
    }
    if (!data.length && head) out.push({ text: head.trimEnd(), meta: { sheet: name, line: rows[h]!.line } })
  }
  lines.forEach((l, i) => {
    const m = /^##\s+(.+?)\s*$/.exec(l)
    if (m) { flush(); name = m[1]! } else sec.push({ text: l, line: i + 1 })
  })
  flush()
  return out
}

function code(text: string): Chunk[] {
  const lines = text.split('\n'), out: Chunk[] = []
  for (let i = 0; i < lines.length;) {
    let end = Math.min(i + WINDOW_LINES, lines.length)
    while (end > i + 1 && lines.slice(i, end).join('\n').length > CAP) end--
    let cut = end
    if (end < lines.length) for (let j = end; j > i + 1; j--) if (!lines[j - 1]!.trim() || DEF.test(lines[j]!)) { cut = j; break }
    const body = lines.slice(i, cut).join('\n').trim()
    for (const t of hardSplit(body, CAP)) if (t.trim()) out.push({ text: t, meta: { line: i + 1 } })
    i = cut
  }
  return out
}

const stamp = /^\[(\d+):(\d{2})(?::(\d{2}))?\]/
/** "[mm:ss]" or "[h:mm:ss]" to ms. */
const stampMs = (m: RegExpExecArray) => (m[3] === undefined ? Number(m[1]) * 60 + Number(m[2]) : (Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000
function transcript(text: string): Chunk[] {
  const out: Chunk[] = []
  let cur: string[] = [], t0 = 0, line = 1, len = 0, now = 0
  const flush = () => { if (cur.length) out.push({ text: cur.join('\n'), meta: { t0, line } }); cur = []; len = 0 }
  text.split('\n').forEach((l, i) => {
    if (!l.trim()) return
    const m = stamp.exec(l)
    if (m) now = stampMs(m)
    for (const piece of hardSplit(l, CAP)) {
      if (cur.length && (now - t0 >= WINDOW_MS || len + 1 + piece.length > CAP)) flush()
      if (!cur.length) { t0 = now; line = i + 1 }
      cur.push(piece)
      len += piece.length + 1
    }
  })
  flush()
  return out
}

export function chunk(kind: ChunkKind, title: string, text: string): Chunk[] {
  void title // the title travels with the doc (store.docText); kept in the signature for engines that embed it per chunk
  let out: Chunk[]
  if (kind === 'memory') out = text.trim() ? [{ text, meta: {} }] : []
  else if (kind === 'markdown') out = markdown(text)
  else if (kind === 'pdf') out = pdf(text)
  else if (kind === 'sheet') out = sheet(text)
  else if (kind === 'code') out = code(text)
  else if (kind === 'transcript') out = transcript(text)
  else out = pack(paras(text.split('\n'), 1)).map((c) => ({ text: c.text, meta: { line: c.line } }))
  out = out.filter((c) => c.text.trim())
  if (!out.length && text.trim()) out = [{ text: text.trim().slice(0, CAP), meta: kind === 'memory' ? {} : { line: 1 } }]
  // Whatever the chunker, no piece may outgrow the embedder's token window (dense CJK is about a token a character).
  return out.flatMap((c) => (fit(c.text, Infinity) < c.text.length ? hardSplit(c.text, CAP).map((t) => ({ ...c, text: t })) : [c]))
}
